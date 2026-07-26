# Service Layer Design

Date: 2026-07-26
Status: Approved, not yet implemented
Scope: sub-projects 0–3 (4–5 explicitly deferred)

## Problem

Business logic and Drizzle queries live in adapters. The same rule gets
reimplemented per entry point, and the copies drift.

Measured surface:

| Layer | Delegates to a shared module | Queries Drizzle inline |
|---|---|---|
| `server/api/**` (132 files) | 59 | 47 (44 do both) |
| `server/utils/mcp/tools/handlers.ts` (746 lines) | 3 methods | 11 of 14 repository methods |
| `server/workers/**` | — | 15 files |

Only three modules are shared between REST and MCP today:
`project-keyword-target-pages.ts`, `project-sync-status.ts`, `serp-import.ts`.

The drift is not hypothetical. `rankheld_get_project_context` returned four
hardcoded `null`s (`gscProperty`, `syncStatus`, `latestSyncAt`,
`persistedContext`) while the UI rendered real values from the same tables. The
type `McpProjectContext` declares those fields optional-nullable, so the stub
typechecked indefinitely and 154 tests passed over it. A separate copy of the
GSC freshness rule lived in `server/api/projects/index.get.ts`.

`server/utils/` is a de-facto service layer already — 22 modules run Drizzle
queries, several over 900 lines — but it has no boundary contract, no naming
convention, and no enforcement, so adapters bypass it freely.

## Goals

1. One implementation per business rule, consumed by REST and MCP alike.
2. Ownership enforcement that cannot be forgotten at a call site.
3. A boundary that stays intact after this refactor ends.

Non-goal: swapping the database, supporting a second persistence engine, or
introducing a DI container.

## Architecture

Three layers. Dependencies point one direction only.

```
adapters:   server/api/**        server/utils/mcp/**      server/workers/**
                 |                       |                       |
                 +-----------+-----------+-----------+-----------+
                             v                                   v
services:   server/services/<domain>/*.ts    (userId in, ownership enforced, domain objects out)
                             |
                             v
repos:      server/repositories/*.repo.ts    (Drizzle only; no auth, no business rules)
                             |
                             v
                        server/db
```

### Enforcement

ESLint `no-restricted-imports` is the deliverable that keeps this from decaying:

- `server/api/**` and `server/utils/mcp/**` may not import `#server/db`.
- `server/services/**` may not import table objects from
  `#server/db/schema.postgres`.
- `server/repositories/**` may not import `#server/services/**` (no cycles).

`server/workers/**` is exempt for now (sub-project 5, deferred).

### Naming and layout

Repositories are named per table; services per use-case, grouped by domain.
Not one god-service per domain.

```
server/repositories/gsc-property.repo.ts     findByProjectIds, findByProjectId
server/repositories/sync-job.repo.ts         latestCompletedByPropertyIds
server/repositories/project.repo.ts          findByCuidAndUser, listByUser
server/services/errors.ts                    ServiceError
server/services/projects/ownership.ts        requireOwnedProject
server/services/projects/sync-status.ts      getProjectSyncStatuses
server/services/performance/overview.ts      getProjectOverview
```

### Error semantics

Services are transport-agnostic, so they cannot throw Nitro's `createError` —
MCP is not HTTP. They throw `ServiceError`; adapters translate.

```ts
// server/services/errors.ts
export class ServiceError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
```

| Adapter | Translation |
|---|---|
| REST endpoint | `throw createError({ statusCode, message })` |
| MCP handler | `throw Object.assign(new Error(message), { statusCode })` |

MCP handlers already hand-roll the second form in four places; this formalizes
it.

### Ownership

One implementation, called first by every project-scoped service:

```ts
export async function requireOwnedProject(userId: string, projectCuid: string) {
  const project = await projectRepo.findByCuidAndUser(projectCuid, userId);
  if (!project) throw new ServiceError(404, "Project not found");
  return project;
}
```

Because `userId` is a required parameter, omitting the check is a type error at
the call site rather than a silent data leak. `findOwnedProject` in
`server/utils/mcp/tools/handlers.ts:32` is deleted.

### DTO boundary

Services return domain objects: real `Date`s, unrounded numbers, schema-named
fields. Adapters own serialization — ISO strings, rounding, and the REST list
endpoint's renames (`cuid`→`id`, `rootUrl`→`domain`).

This freezes existing REST response shapes while MCP chooses its own: same
data, different wire format, no coupling between the two.

Repositories return rows and never DTOs. No `.toISOString()`, no rounding, no
computed fields. A repo that shapes output becomes contested by every service
that calls it.

### Determinism

Services that compute time windows take an explicit `now: Date`, defaulted at
the adapter boundary. Required for stable snapshots, and it fixes a latent bug:
several endpoints compute `thirtyDaysAgo` independently and can straddle UTC
midnight within one request.

### Hypertable safety

`gsc_daily` and siblings are chunked by `date`. Any service scanning them bounds
the range (`subtractDaysIso`, see `server/utils/date-window.ts`). An unbounded
`MAX(fetched_at)` Append-scans every chunk since project creation and
transiently fails with `53200 out_of_memory`. The freshness probe is capped at
30 days.

## Testing

### Current state

`server/api/projects/__tests__/overview.test.ts` seeds a real database, imports
`db` directly, and wraps setup in try/catch — so it writes to whatever
`DATABASE_URL` points at (the dev database) and passes silently when the
database is unreachable. A test that passes because the database was missing
would let this entire refactor land green while verifying nothing.

### Harness

```
server/test/db.ts          connect to TEST_DATABASE_URL, run migrations once
server/test/factories.ts   makeUser, makeProject, makeGscProperty, makeDaily
server/test/harness.ts     withCleanDb(fn) — truncate + seed per suite
```

Rules:

- Integration tests read `TEST_DATABASE_URL`, never `DATABASE_URL`, and refuse
  to run when the two are equal.
- `TEST_DATABASE_URL` unset: skip loudly with a printed warning locally; hard
  failure when `CI=true`.
- The database comes from the TimescaleDB service in `docker-compose.ci.yml`,
  plus a `db:test:up` script for local runs.
- Existing try/catch-seeded tests migrate onto the harness in sub-project 0, so
  only one seeding style survives.

### Characterization flow

Per endpoint slice:

1. Seed a fixed dataset via factories (fixed dates; no `Date.now()`).
2. Invoke the handler with a mock H3 event and stubbed session.
3. Snapshot the full JSON response; commit it as the contract.
4. Extract queries into repository + service; the endpoint becomes an adapter.
5. Re-run. The snapshot must match byte-for-byte. A diff means behavior
   changed — investigate rather than re-record.

## Sub-projects

Sequential. Each merges to `dev` before the next begins.

| # | Sub-project | Contents |
|---|---|---|
| 0 | Test harness + lint rules | `server/test/*`, `db:test:up`, CI wiring, lint rules in warn mode with violations catalogued, existing seeded tests migrated |
| 1 | Projects & sync domain | `project.repo`, `gsc-property.repo`, `sync-job.repo`, `services/projects/*`; rewires `api/projects/index.get.ts` and the MCP project repository. Proves the pattern. |
| 2 | Performance & GSC reads | `overview.get.ts` (1148 lines), `queries/[query].get.ts` (422), `pages/[slug].get.ts` (403), `queries.get.ts` (401), `performance/daily-details.get.ts` (366), `pages.get.ts` (309), plus the MCP performance repository |
| 3 | Annotations & keyword targets | `services/annotations/*`; retires the 230-line annotation repository in `handlers.ts`; folds in `project-performance-annotations.ts` and `project-keyword-target-pages.ts` |

Deferred, documented as a decision rather than an oversight:

- **4 — SERP & keyword groups**: `serp-keywords.ts` (965), `keyword-groups.ts`
  (592) keep their current shape.
- **5 — Workers**: 15 files keep direct database access; the lint rule does not
  cover `server/workers/**`.

### Effort

Sub-project 2 is a multi-session effort on its own. 0, 1, and 3 are roughly a
session each.

## Worktrees and branching

One worktree per sub-project, run sequentially. Concurrent execution would
produce three competing service conventions and collide in
`server/repositories/`.

| Worktree | Branch | Base |
|---|---|---|
| `../rankheld-svc-0-harness` | `feat/service-layer-harness` | `dev` |
| `../rankheld-svc-1-projects` | `feat/service-layer-projects` | `dev` after 0 merges |
| `../rankheld-svc-2-performance` | `feat/service-layer-performance` | `dev` after 1 merges |
| `../rankheld-svc-3-annotations` | `feat/service-layer-annotations` | `dev` after 2 merges |

`dev` is the integration branch; `dev` → `main` once all four land and the app
has been run manually.

### Exit criteria

All four required per sub-project. No partial merges.

1. `npx tsc --noEmit` clean.
2. Full vitest suite green with `TEST_DATABASE_URL` set.
3. Characterization snapshots unchanged from the pre-refactor baseline.
4. No new `#server/db` import under `server/api/**` or `server/utils/mcp/**`.

### Rollback

Each sub-project is one squashed merge commit into `dev`, revertable
independently. No sub-project leaves the codebase half-migrated: an endpoint
either fully delegates or is untouched.

### Lint rollout

Rules land in sub-project 0 as warnings with the existing violations
catalogued. Each sub-project drives the count down. They flip to errors at the
end of sub-project 3, scoped to the paths actually cleaned, so the boundary
cannot silently regress.

## Open risks

1. **Sub-project 2 scale.** Six large endpoints, the highest-traffic reads in
   the app. If characterization proves too slow there, the fallback is to split
   it per-endpoint rather than weaken verification.
2. **Existing silent-skip tests.** Turning on the hard CI failure will likely
   surface tests that have never actually run. Expect sub-project 0 to grow
   once that list is known.
3. **Response-shape freeze.** Characterization locks current REST output,
   including any existing bugs. Fixing such a bug means deliberately
   re-recording a snapshot with a note, not silently accepting a diff.
