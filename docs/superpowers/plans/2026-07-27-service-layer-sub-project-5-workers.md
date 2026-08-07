# Service Layer Sub-Project 5: Workers, Remaining Adapters & Enforcement — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the programme — move the worker processors and the last stragglers onto the service layer, then flip the layering rules to `error` repository-wide, with nothing exempted.

**Architecture:** Unchanged. Workers become a third adapter kind alongside REST and MCP: they parse a job, call services, and translate errors — they do not query.

**Tech Stack:** Nuxt 4 / Nitro, Drizzle ORM + `postgres-js`, TimescaleDB, BullMQ workers, Vitest 3.2, pnpm 10.

## Global Constraints

- **NEVER connect to `DATABASE_URL`.** An agent-run script deleted the development database on 2026-07-27 this way. Use `AGENT_DATABASE_URL` (SELECT-only); never assign `DATABASE_URL` in a script. See `AGENTS.md`.
- **NEVER start, stop or restart a container** — the developer's action, even when blocked.
- pnpm only; `npx tsc --noEmit` must exit 0 before every commit.
- Characterize before moving; every snapshot stays byte-identical unless a task explicitly sanctions a change.
- Verify with the JSON reporter's `success` flag. Boundary tests must be proven able to fail. Probe every lint rule with a file that violates it in every way the layer forbids.
- The shared Postgres exhausts file descriptors under load — small batches, `pnpm db:test:reset` between them.
- `dev` is the integration branch. Branch: `feat/service-layer-workers`, based on `dev` **after sub-project 4 merges**.

## Scope — larger than "the workers"

Sub-project 5 was originally scoped as "15 worker files + flip lint to error". An audit during sub-project 2 found that incomplete: **~6 adapters belong to no planned sub-project at all** and must be cleaned before a repository-wide flip is possible.

| Group                   | Files | Notes                                                                                                                                        |
| ----------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker processors       | 15    | `t2-derive` (836), `page-status-check` (754), `gsc-backfill` (666), `gsc-incremental`, `serp-*`, `cwv-*`, plus `lib/cron-scheduler.ts` (792) |
| GSC OAuth & connections | 3     | `gsc/oauth-start.get`, `gsc/oauth-callback.get`, `gsc/connections/[id]/sites.get` — token handling, treat carefully                          |
| Miscellaneous adapters  | ~4    | `projects/[cuid]/cwv.get`, `events.get` (SSE), `sitemaps.get`, `admin/page-status-checks.post`, `account/mcp/consents/[id].delete`           |

### Measured inventory, 2026-07-28

The estimate above understated it. With the lint config made honest (`5914e5a`),
the real figure is **46 files / 83 import sites**:

| Directory          | Files | Sites |
| ------------------ | ----- | ----- |
| `server/api`       | 27    | 48    |
| `server/utils/mcp` | 4     | 7     |
| `server/workers`   | 15    | 28    |

The api figure is roughly double the "~6 unplanned adapters" this plan assumed,
because whole families were never counted: `admin/users/*`, `admin/dataforseo/*`,
`dataforseo/locations/*`, `projects/count.get`, `projects/index.post`,
`resend-verification.post`, `dev/auto-login.post`.

The work is **width, not depth**. Layer direction is already clean — no service
imports a Drizzle table, no repository imports a service — and the audit found
no file in the inventory that needs an architecture decision. Roughly 40 are
mechanical rewires onto repositories that already exist.

Budget extra care for one: **`page-status-check.ts` has two _dynamic_
`await import("#server/db/schema.postgres")` calls inside function bodies**
(around lines 694 and 734). Find out why they are dynamic before converting them
— a mid-function dynamic import usually signals a deliberate lazy load, often to
dodge a require cycle, which a static rewire would reintroduce.

---

### Task 1: The system context

Workers act with no user. Sub-project 1 chose `userId`-first service signatures with ownership enforced inside, so workers need an explicit, greppable bypass rather than a second copy of every service.

Add `server/services/context.ts` exposing a system context — e.g. `asSystem(reason: string)` — and give the project-scoped services an overload that accepts it in place of a `userId`. Requirements:

- The bypass must be **visible at the call site**: `getProjectOverview(asSystem("gsc-backfill"), projectCuid)` reads differently from a user call, and `rg "asSystem\("` enumerates every privileged path.
- It must be **impossible to construct accidentally** — a branded type, not a magic string.
- `requireOwnedProject` keeps throwing 404 for user contexts; the system context resolves the project without an ownership check.
- Add a unit test asserting a user context still cannot reach another user's project, and **prove it fails** if the check is removed.

This task is the architectural crux of the sub-project. Get it reviewed before the worker migrations depend on it.

---

### Task 2: Characterize the workers

Workers have no HTTP response to snapshot, so characterize them by **observable effect**: given a seeded database and a job payload, run the processor and assert the rows it wrote, the events it emitted and the job state it left behind.

Start with the highest-value processors: `gsc-incremental`, `gsc-backfill`, `serp-enqueue`/`serp-reconcile`, `page-status-check`. `t2-derive` (836 lines) and `cron-scheduler` (792) may need their own tasks.

Where a processor calls an external API (DataForSEO, Google, browserless), stub at the client boundary — never let a test make a network call. Record what you stub.

---

### Task 3: Worker repositories and services

Extend existing repositories rather than duplicating them. `serp-import.ts` is already shared between workers and the API surface (sub-project 4) — converge both on one service.

Preserve, verbatim, the resilience machinery these processors carry: chunking, retry/backoff, the DataForSEO status-code guards, in-flight dedup, the abandoned-task sweep, and every hypertable date bound. This code exists because of production incidents; a "cleaner" rewrite loses that knowledge silently. Move it, do not redesign it.

---

### Task 4: Rewire the workers

One processor per commit, each gated on its Task 2 characterization. After each: `rg -n "#server/db|schema.postgres" <file>` returns nothing.

Keep each processor's error handling and job-failure semantics identical — a job that used to retry must still retry, and one that used to dead-letter must still dead-letter. Test that explicitly; it is not visible in a row-level assertion.

---

### Task 5: The remaining adapters

The unplanned files — **31, not ~6** (27 under `server/api`, 4 under
`server/utils/mcp`). Two need care:

- **GSC OAuth** (`oauth-start`, `oauth-callback`, `connections/[id]/sites`) handles refresh tokens. Move the persistence behind a repository without changing the token lifecycle, and never log or snapshot a token value.
- **`events.get.ts`** is a Redis-backed SSE stream, not a request/response endpoint. Characterize it by asserting the events published for a seeded change, and keep the subscription lifecycle exactly as-is.

### The two "known exceptions" are not exceptions — audited 2026-07-28

Both were carried as open questions needing a decision. Neither does.

**`admin/dataforseo/tracked-keywords/[id].patch.ts` does not need `asSystem`.**
The system context exists to bypass _project-ownership_ resolution for callers
that hold a project cuid but no user. This endpoint has no project cuid at all —
it addresses a `trackedKeywords.id` directly, behind `requireAdmin`. There is no
ownership check to bypass, so routing it through `requireOwnedProject` would be
ceremony over a check that structurally does not apply.

The real gap is one function: `tracked-keyword.repo.ts` already has
`update(id, patch)` but without `.returning()`, and the endpoint needs
`{id, serpKeywordId}` back. Add that sibling, wrap it in a thin service beside
`recomputeSerpKeywordFrequency`, and the adapter drops its `db` import. **That
also kills `server/utils/serp-keywords.ts` (~395 lines)** — this endpoint is its
last production importer, so it becomes a Task 7 deletion. No ownership tradeoff:
`requireAdmin` is and remains the gate.

**The groups front is mechanical.** Neither `groups/index.get.ts` nor
`page-groups/index.get.ts` imports `#server/db` directly; they reach it through
`keyword-groups.ts`, `keyword-group-list-metrics.ts` and `page-groups.ts`.
`server/services/groups/keyword-group-shared.ts` already covers most of it. What
is missing:

- A **plural** `loadKeywordGroupsWithRules` — the service has only the singular
  `loadKeywordGroupByCuid`, and `keyword-group.repo.ts` already has the two calls
  it needs (`listGroupsByProject`, `listRulesByGroupIds`). Follow the singular.
- Two genuinely new repo queries, `fetchActiveQueries` and
  `fetchKeywordGroupQueryPagePairs`, against the same tables and in the same
  shape as the existing `queryMetricsByQueries`.

Same for page-groups: only the plural `loadPageGroupsWithRules` is missing, and
`page-group.repo.ts` already has both backing calls. While rewiring, switch both
adapters from `resolveOwnedProject` to `requireOwnedProject`.

---

### Task 6: Flip the layering rules to `error`, repository-wide

The point of the entire programme.

Preconditions, all verifiable:

1. `npx eslint server/api server/utils/mcp server/workers` reports **zero** `no-restricted-imports` warnings.
2. Every service and repository respects its own direction (services import no tables; repositories import no services).

> **Precondition 1 was gameable until `5914e5a`. Read this before trusting it.**
>
> That command reported ~31 warnings while 46 files / 83 sites actually violated
> the layering, because the checker had three blind spots:
>
> - `server/workers/**` was in no rule block's `files` glob at all — the rule
>   never looked there, hiding 15 files.
> - The `~~/server/db` alias evaded every `paths` entry, hiding 19 files that
>   import `db` and table objects exactly as the banned files do.
> - The relative form (`../../db`) evaded too.
>
> `5914e5a` closes all three and probes each in both directions. **The mechanism
> generalises: `paths` bans a specifier _string_, not a module.** Every alias for
> the same module is a separate hole, so banning a module by name only works if
> you enumerate every name it can be reached by — that is what `patterns` is for.
>
> Precondition 2 is already met as of 2026-07-28: zero direction violations.

Then replace the scoped `error` blocks with a single repository-wide `error` rule and delete the `warn` variant. **No ignore list.** If anything still needs an exemption, the flip is premature — report what remains and why instead of exempting it.

Probe the final rule with a file violating it in every way the layer forbids (`#server/db`, `#server/db/schema.postgres`, a relative `../../db`), confirm each errors, then delete the probe and confirm `git status` is clean.

Note the known bypass carried since sub-project 0: `no-restricted-imports` `paths` matches exact specifiers, so a relative import evades it. If the probe shows `../../db` slipping through, add a `patterns` entry that catches it — remembering that `patterns.group` uses gitignore-style globs where a leading `#` must be escaped.

---

### Task 7: Close the programme

- Delete any module left with no importers. Confirmed dead as of 2026-07-28 by a
  real import graph (resolving `#server/`, `#shared/`, `~~/`, `~/` and relative
  specifiers against the file tree — not substring greps):
  - `server/utils/cache.ts` — 0 importers.
  - `server/services/serp/volume-pending.ts` — 0 importers. It is a re-export
    shim duplicating `server/utils/serp-volume-pending.ts`, which is the one
    `serp-volume-enqueue` actually imports. Decide whether the worker should
    repoint at the services copy or the services copy should just go.
  - `server/utils/serp-keywords.ts` — will reach 0 once the admin patch endpoint
    is rewired (see Task 5).
- Update `docs/superpowers/notes/2026-07-26-layering-violations.md`: final count (target zero), the date enforcement began, and how to keep it there.
- Update `docs/superpowers/notes/2026-07-26-sub-project-0-followups.md`: close everything fixed; leave the open product findings clearly marked as real, deliberate and snapshot-frozen.
- Write a short closing note in `docs/superpowers/specs/2026-07-26-service-layer-design.md` recording what the programme actually delivered versus what it planned, including the scope the original spec missed.

---

## Exit Criteria

1. `npx tsc --noEmit` exits 0.
2. Unit and integration suites report `success: true` (integration in batches).
3. Every characterization snapshot byte-identical, except where explicitly sanctioned.
4. **No file under `server/api/**`, `server/utils/mcp/**` or `server/workers/**` imports `#server/db` or a Drizzle table.**
5. The layering rules are `error`, repository-wide, with no ignore list, and the rule has been probed against every bypass form.
6. Every privileged system-context call site is greppable via `rg "asSystem\("`.

## Carried Product Findings (still open, deliberately)

String-typed `clicks`/`impressions`; silent drops of GSC rows with no matching `pages` row; the missing country predicate on the query/page attribution join; string-typed `trend[].clicks` in the unassigned-keyword branch. Each is frozen in a snapshot. Fixing any is a separate, deliberate decision with a sanctioned re-record — not cleanup to fold into this work.
