# Service Layer Design

Date: 2026-07-26
Status: Implemented and merged (`d207658`). See the closing note at the end of
this document for the final counts.
Scope: sub-projects 0–5. Sub-projects 4 (SERP) and 5 (workers) were deferred at
design time, as the body below still reads, but both landed before the
programme closed on 2026-07-28.

> This document is the design as it was argued in July 2026, kept as the record
> of what was decided and why. It is not a description of the current codebase:
> where the two differ, the body is the older of the two. For the layering as it
> stands, see `docs/architecture/decisions/ADR-009-service-repository-layering.md`
> and `eslint.config.mjs`, which is the executable version of the rule.

## Problem

Business logic and Drizzle queries live in adapters. The same rule gets
reimplemented per entry point, and the copies drift.

Measured surface:

| Layer                                            | Delegates to a shared module | Queries Drizzle inline      |
| ------------------------------------------------ | ---------------------------- | --------------------------- |
| `server/api/**` (132 files)                      | 59                           | 47 (44 do both)             |
| `server/utils/mcp/tools/handlers.ts` (746 lines) | 3 methods                    | 11 of 14 repository methods |
| `server/workers/**`                              | —                            | 15 files                    |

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

_(Superseded: workers joined the rule at `error` on 2026-07-28 when sub-project
5 landed, `server/utils/**` on 2026-07-29, and `server/routes/**` /
`server/emails/**` on 2026-07-30. The services rule also bans `#server/db` and
`drizzle-orm` outright, not just table objects. Current state:
`eslint.config.mjs`.)_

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

| Adapter       | Translation                                               |
| ------------- | --------------------------------------------------------- |
| REST endpoint | `throw createError({ statusCode, message })`              |
| MCP handler   | `throw Object.assign(new Error(message), { statusCode })` |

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

| #   | Sub-project                   | Contents                                                                                                                                                                                                                 |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0   | Test harness + lint rules     | `server/test/*`, `db:test:up`, CI wiring, lint rules in warn mode with violations catalogued, existing seeded tests migrated                                                                                             |
| 1   | Projects & sync domain        | `project.repo`, `gsc-property.repo`, `sync-job.repo`, `services/projects/*`; rewires `api/projects/index.get.ts` and the MCP project repository. Proves the pattern.                                                     |
| 2   | Performance & GSC reads       | `overview.get.ts` (1148 lines), `queries/[query].get.ts` (422), `pages/[slug].get.ts` (403), `queries.get.ts` (401), `performance/daily-details.get.ts` (366), `pages.get.ts` (309), plus the MCP performance repository |
| 3   | Annotations & keyword targets | `services/annotations/*`; retires the 230-line annotation repository in `handlers.ts`; folds in `project-performance-annotations.ts` and `project-keyword-target-pages.ts`                                               |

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

| Worktree                        | Branch                           | Base                 |
| ------------------------------- | -------------------------------- | -------------------- |
| `../rankheld-svc-0-harness`     | `feat/service-layer-harness`     | `dev`                |
| `../rankheld-svc-1-projects`    | `feat/service-layer-projects`    | `dev` after 0 merges |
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

---

# Closing note — 2026-07-28

The programme is complete. Merged to `dev` as `d207658`.

```
adapters importing the database   46 files / 83 sites  ->  0 / 0
eslint no-restricted-imports      error, repository-wide, no ignore list
tsc                               0 errors
unit                              880 tests, success: true
integration                       692 tests, 16/16 batches, 0 failed
```

## What the plan got right

The five-sub-project split held. So did the central rule — **characterize before
you move** — which is the only reason 45 files could be rewired by seven agents
in parallel on the last day. The measure of that is not the tests that passed but
the fixes that _didn't happen_: nine deliberately-wrong behaviours survived
untouched, including a Redis lock that releases another job's lock and a
not-ready result counted as neither success nor failure. Every agent spent hours
in code that visibly wanted repairing, and the characterization suites would have
failed if any had obliged.

## What the plan missed

**Scope, by roughly a factor of five.** Sub-project 5 was scoped as "15 worker
files plus flip the lint rule". The real figure was 46 files across three roots:
whole families were never counted — `admin/users/*`, `admin/dataforseo/*`,
`dataforseo/locations/*`, `projects/count.get`, `projects/index.post`,
`resend-verification.post`, `dev/auto-login.post`, and all four MCP files.

**Two "architectural exceptions" that were not architectural.** The admin
tracked-keywords PATCH endpoint was carried for months as needing either an
admin-context service or permanent-exception status. It is id-based with no
project cuid, so there was no ownership check to bypass and `asSystem` would have
been ceremony; it needed one repository function returning `{id, serpKeywordId}`.
That single function retired `serp-keywords.ts` — 965 lines. The groups/page-groups
"unowned migration front" was likewise two plural loaders and two aggregate
queries following patterns that already existed.

**That verification, not implementation, is where the expensive defects live.**
The two costliest findings of the programme were both guarantees that did not
hold, and both looked green:

- `npx tsc --noEmit` had been passing against a **stale `.nuxt`**. `tsconfig.json`
  is only `{"extends": "./.nuxt/tsconfig.json"}`, and the generated config had
  drifted. Run `nuxi prepare` first and 7 real errors appear — CI had been red
  since sub-project 3, and locally it looked fine because nobody regenerates
  `.nuxt`.
- The layering rule reported **31 violations where 83 existed**. Flipping it to
  `error` at that point would have turned CI green with 46 files still dirty.

Four guards in this programme could not fail: a lint glob matching nothing, a
probe testing the one path where the bug did not apply, an atomicity test whose
validation threw before reaching the database, and the layering rule itself. A
fifth was refused at the moment of writing, when an agent declined to repoint a
source-grep assertion that would have matched an unrelated call and passed
regardless of the regression it was named for.

## What characterization found that nothing else would have

Around 25 real defects, each pinned by a test so none can drift silently — see
`docs/superpowers/notes/2026-07-26-sub-project-0-followups.md`. Two were shipped
features that did nothing at all:

- **Rendering detection had never run, on any project.**
  `.selectDistinct(...).orderBy(() => Math.random())` compiles to `ORDER BY $1`,
  which Postgres rejects with 42P10 every time; the surrounding catch swallowed
  it and returned `[]`. `renderingMode` and `renderingDetectedAt` were dead
  columns. A SQL construction bug was indistinguishable from "this project has
  no pages" — both returned success.
- **The Browserless half was independently inert**, hardcoding `canonicalUrl`,
  `metaRobots`, `title` and `robotsBlocked` to null in every branch.

One pattern recurred in **nine unrelated files**: an outcome the code's
two-bucket accounting has nowhere to put. A not-ready result counted as neither
success nor failure; a "Too many redirects" message discarded at insert; a failed
fan-out item leaving no audit row; a URL rejected with only a `console.warn`.
Each is invisible in monitoring _because_ the totals stay internally consistent.
That is a design property of the worker layer, not nine coincidences, and it is
worth deciding once rather than nine times.

## The rules that earned their place

Carried forward in the remaining-work spec's "Process rules worth keeping",
with four added by this programme's final stretch: verify the file you are
reading is the file in effect; a mitigation that moves a failure later reads as
a fix; success inferred from "it didn't throw" can be reported by never
finishing; and where a defect was found is more informative than that it was
found.
