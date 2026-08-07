# Service Layer Sub-Project 2: Performance & GSC Reads — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the six GSC read endpoints — including the 1148-line `overview.get.ts` — onto the service layer established by sub-project 1, each gated by a characterization snapshot written before its logic moves. Also close the `ServiceError` message-leak at the MCP boundary.

**Architecture:** Unchanged from sub-project 1: adapters (`server/api`, `server/utils/mcp`) → services (`server/services`) → repositories (`server/repositories`) → Drizzle. ESLint enforces every boundary. Copy sub-project 1's conventions rather than inventing new ones.

**Tech Stack:** Nuxt 4 / Nitro (h3 1.15), Drizzle ORM + `postgres-js`, TimescaleDB, Vitest 3.2 (`unit` + `integration`), pnpm 10.

## Global Constraints

- **NEVER connect to `DATABASE_URL`.** An agent-run script deleted the development database on 2026-07-27 by assigning `process.env.DATABASE_URL` and then importing `#server/db` — ESM hoisting meant the pool was already open against the real database. There was no backup. Use `AGENT_DATABASE_URL` (SELECT-only) for inspection, and never assign `DATABASE_URL` in a script. See `AGENTS.md`.
- Package manager is **pnpm**. `npx tsc --noEmit` must exit 0 before every commit.
- **Every committed characterization snapshot must stay byte-identical** unless a task explicitly sanctions a change. `git diff --stat -- '*.snap'` is the gate. A moved snapshot means behavior moved: stop and report BLOCKED rather than re-recording.
- Verify suites with the JSON reporter's `success` flag, never the printed counts — a suite that fails to _load_ reports zero failed tests on a red run:
  ```bash
  npx vitest run --project integration --reporter=json --outputFile=/tmp/r.json >/dev/null 2>&1
  node -e 'const j=require("/tmp/r.json");console.log("success="+j.success+" suites "+j.numPassedTestSuites+"/"+j.numTotalTestSuites+" tests "+j.numPassedTests+"/"+j.numTotalTests)'
  ```
- Integration tests are `*.itest.ts`; unit tests are `*.test.ts` and must not touch a database.
- **A boundary test must be able to fail.** Seed fixtures where the injected clock and the real clock disagree, and prove it: sabotage the code, watch the test fail, revert, watch it pass. A test never observed failing is not yet a test. (Sub-project 1 shipped two non-discriminating tests before this rule existed.)
- **Probe every new lint rule with a file that violates it in every way the layer forbids.** Sub-project 1 shipped one silently-inert rule (unescaped `#` in a gitignore-style glob) and one rule that banned table imports while leaving the connection reachable. "The rule fires" and "the rule covers the bypass" are different claims.
- The shared Postgres has crashed under file-descriptor exhaustion nine times. `could not create file ...: File exists` (58P02) or "database system is not yet accepting connections" is environmental: wait, run `pnpm db:test:reset`, retry, and say so. Never work around it in code.
- `dev` is the integration branch. Branch: `feat/service-layer-performance`, based on `dev`.

## Inherited Interfaces (use; do not recreate)

```ts
// server/services/errors.ts        ServiceError(statusCode, message)
// server/services/projects/ownership.ts   requireOwnedProject(userId, projectCuid)  // throws 404
// server/services/projects/sync-status.ts getProjectSyncStatuses(ids, now?), getProjectSyncStatus(id, now?)
// server/services/projects/list.ts        listProjectsForUser(userId, now?), listProjectsPageForUser(userId, {limit, cursor}, now?)
// server/services/projects/context.ts     getProjectContext(userId, projectCuid, now?)
// server/repositories/project.repo.ts     findByCuidAndUser, listByUser, listByUserAfterId
// server/repositories/gsc-property.repo.ts findByProjectIds
// server/repositories/gsc-daily.repo.ts    latestFetchedAtByPropertyIds(propertyIds, sinceIsoDate)
// server/repositories/sync-job.repo.ts     latestCompletedByPropertyIds
// server/repositories/mcp-project-context.repo.ts listByProjectAndUser
```

Conventions to copy exactly: `import * as repo from "#server/repositories/x.repo"` (no barrels); services take `userId` first and enforce ownership internally; services accept `now: Date = new Date()` as the last parameter; repositories return rows with no DTO shaping; adapters translate `ServiceError` and own all wire formatting.

## What This Sub-Project Covers

| Endpoint                                                      | Lines | Tables                                     |
| ------------------------------------------------------------- | ----- | ------------------------------------------ |
| `server/api/projects/[cuid]/overview.get.ts`                  | 1148  | gsc_daily, gsc_daily_query, gsc_daily_page |
| `server/api/projects/[cuid]/queries/[query].get.ts`           | 422   | gsc_daily_query                            |
| `server/api/projects/[cuid]/pages/[slug].get.ts`              | 403   | gsc_daily_page, gsc_daily_query            |
| `server/api/projects/[cuid]/queries.get.ts`                   | 401   | gsc_daily_query                            |
| `server/api/projects/[cuid]/performance/daily-details.get.ts` | 366   | gsc_daily, gsc_daily_query                 |
| `server/api/projects/[cuid]/pages.get.ts`                     | 309   | gsc_daily_page                             |

Plus the `performanceRepository` in `server/utils/mcp/tools/handlers.ts`.

`server/utils/project-performance-filters.ts`, `project-performance-kpi-deltas.ts` and `concurrency.ts` perform **no database access** — they stay where they are and are imported by services unchanged.

---

### Task 1: Unblock endpoint characterization

**Files:**

- Modify: `server/test/endpoint.ts`
- Create: `server/test/__tests__/endpoint-params.itest.ts`

**Interfaces:** Produces a shim that can invoke every endpoint in this sub-project.

`installNitroGlobals` currently installs `getRouterParam` (singular). `overview.get.ts:259` calls `getRouterParams` (**plural**), which is not installed — importing it under Vitest throws `ReferenceError`. That single missing global is the entire prerequisite; `buildEvent` already supplies `context.params`, a query-bearing path and `node.req`. Sub-project 0's notes anticipated a `buildEvent` rewrite; that was wrong.

- [ ] **Step 1: Add the missing global**

In `server/test/endpoint.ts`, import `getRouterParams` from `h3` and add it to the `globals` object beside `getRouterParam`.

- [ ] **Step 2: Write a probe that imports the largest endpoint**

Create `server/test/__tests__/endpoint-params.itest.ts`. It must import `server/api/projects/[cuid]/overview.get.ts`, invoke it via `callEndpoint` with `params: { cuid }` and a mocked session, and assert a 404 for a project the user does not own. That proves the module loads and router params reach the handler, without depending on overview's full response shape.

Follow the established pattern: `installNitroGlobals()` at module top, `vi.mock("#server/utils/auth", ...)` in the file itself (it is hoisted per module and cannot be applied from a helper), `describeIntegration` + `withCleanDb`, and `await mockSession(...)` — it is async.

- [ ] **Step 3: Confirm no other helper is missing**

Run:

```bash
rg -o "\bget[A-Z][A-Za-z]*|\breadBody\b|\bsend[A-Z][A-Za-z]*|\bsetResponse[A-Za-z]*" "server/api/projects/[cuid]"/*.get.ts "server/api/projects/[cuid]"/*/*.get.ts | sort -u
```

Everything returned must either be installed by `installNitroGlobals` or be something other than an h3 helper (`getSession` is a method on `auth.api`; `getDate`/`getTime`/`setUTCDate` are `Date` methods; `getProjectPerformance*` are local utils). Report the list.

- [ ] **Step 4: Verify and commit**

Both suites via the JSON method, `tsc` clean, then:

```bash
git add server/test
git commit -m "test: let the endpoint shim invoke handlers that use getRouterParams"
```

---

### Task 2: Characterize the six endpoints

**Files:**

- Create one `*.characterization.itest.ts` per endpoint under the endpoint's `__tests__` directory.

**Interfaces:** Produces six committed snapshots — the contracts Tasks 4–6 must reproduce byte-for-byte.

This is the task that makes the rest safe. Write all six before moving any logic.

Read each endpoint first and note what its response contains. Seed one fixture per endpoint via the factories (`makeUser`, `makeProject`, `makeGscProperty`, `makeDaily`), plus rows in `gsc_daily_query` / `gsc_daily_page` as needed — there is no factory for those two yet, so add `makeDailyQuery` and `makeDailyPage` to `server/test/factories.ts` following the existing style (deterministic values, explicit `fetchedAt`, no `Date.now()`).

Requirements for every snapshot:

- **Pin the clock.** These endpoints compute windows from `new Date()`. Use `vi.useFakeTimers({ toFake: ["Date"] })` with a fixed instant and restore in `finally`, as `server/api/projects/__tests__/index.characterization.itest.ts` does. Without this the snapshots rot daily.
- **Sort before snapshotting** — no query here has a total `ORDER BY` guarantee.
- **Normalize only what genuinely varies** (creation-derived dates). Everything else is contract, including any type inconsistency you find.
- **Eyeball every generated snapshot** against the fixture before committing. Confirm the numbers are the ones you seeded. A snapshot capturing wrong values is a broken fixture, not a contract — fix the fixture, delete the snapshot, regenerate.
- Add a **404 case** per endpoint (project owned by another user) and confirm it is non-vacuous.

Commit each endpoint's snapshot separately so a later bisect can attribute failures.

- [ ] **Step 1** Add `makeDailyQuery` / `makeDailyPage` factories; commit.
- [ ] **Step 2** `overview.get.ts` — the largest. Its response includes KPI totals, trend windows, top queries, top pages and ranking-bucket counts. Cover a project with two properties if the code aggregates across them.
- [ ] **Step 3** `queries.get.ts` and `queries/[query].get.ts` (the latter takes a query string param).
- [ ] **Step 4** `pages.get.ts` and `pages/[slug].get.ts`.
- [ ] **Step 5** `performance/daily-details.get.ts`.
- [ ] **Step 6** Re-run every snapshot twice; the second run must report them as passed, not written.

---

### Task 3: Query and page repositories

**Files:**

- Create: `server/repositories/gsc-daily-query.repo.ts`, `server/repositories/gsc-daily-page.repo.ts`
- Modify: `server/repositories/gsc-daily.repo.ts`

**Interfaces:** Produces the row-level query surface the services need.

Derive the method list from what the six endpoints actually run — do not invent a generic query builder. Repositories return rows only: no rounding, no `toISOString`, no computed fields.

**Two hypertable rules, both load-bearing:**

1. **Every date range stays a SQL bound.** `gsc_daily*` are chunked by `date`; filtering in JS Append-scans every chunk and transiently fails with `53200 out_of_memory`.
2. **Preserve the chunking and retry logic.** `overview.get.ts` deliberately splits long ranges (`DAILY_METRIC_QUERY_CHUNK_DAYS = 31`), bounds concurrency (`REACH_QUERY_CONCURRENCY = 2`, via `#server/utils/concurrency`) and detects `53200` explicitly (`isPostgresOutOfMemoryError`). That is not incidental — it is why the endpoint survives large ranges. Move it with the queries, into the repository layer, and keep the constants' values identical. If you believe a chunk boundary is wrong, report it rather than changing it.

Raw `sql\`MAX(...)\``aggregates over`timestamp`columns must be decoded with`.mapWith(column)`— a bare`new Date(string)`parses in host-local time and reintroduces the bug sub-project 1 fixed (measured at −7,200,000 ms under`Europe/Berlin`). Guarded by `server/repositories/**tests**/timestamp-roundtrip.itest.ts`.

---

### Task 4: Overview service and rewire

**Files:**

- Create: `server/services/performance/overview.ts` (+ focused submodules if it exceeds ~300 lines)
- Modify: `server/api/projects/[cuid]/overview.get.ts`

The 1148-line endpoint contains many **pure** helpers (`toNumber`, `calculatePosition`, `calculatePositionChange`, `calculateTrendWindows`, `aggregateDailyPerformanceRows`, `normalizeDailyAggregateRows`). Pure logic moves into the service unchanged — do not rewrite it while relocating it. Only the database calls become repository calls.

The endpoint keeps: session, `getRouterParams`, filter parsing via `getProjectPerformanceRequestFilters`, `ServiceError` → `createError` translation, and serialization.

**Gate:** the overview snapshot stays byte-identical, and `rg -n "#server/db|schema.postgres" "server/api/projects/[cuid]/overview.get.ts"` returns nothing.

Split this task if the diff exceeds ~400 lines — a reviewer cannot meaningfully verify more than that against a 1148-line original.

---

### Task 5: Query and page services and rewire

**Files:**

- Create: `server/services/performance/queries.ts`, `server/services/performance/pages.ts`
- Modify: the four remaining endpoints

Same shape as Task 4, one endpoint at a time, each gated by its own snapshot. Commit per endpoint.

`queries.get.ts` also imports `#server/utils/project-keyword-target-pages`, which **does** query the database. Leave it alone in this sub-project — sub-project 3 owns keyword target pages. Note the cross-dependency in your report.

---

### Task 6: MCP performance repository and the ServiceError leak

**Files:**

- Create: `server/utils/mcp/tools/__tests__/performance.characterization.itest.ts`
- Modify: `server/utils/mcp/tools/handlers.ts`, `server/api/mcp/index.post.ts`

**Characterize `rankheld_analyze_performance` before touching it**, exactly as sub-project 1 did for the project tools.

Then move `performanceRepository` onto the services from Tasks 4–5, and fix the leak the sub-project 1 review found:

> `server/api/mcp/index.post.ts` passes `error.message` straight to the client. Today only 404s reach it, and their messages are safe. This sub-project makes services throw `ServiceError` with other statuses, so the first non-404 would hand an internal message to an MCP client.

Translate explicitly at the MCP boundary: map known statuses to client-safe messages, and anything unexpected to a generic message with the detail logged server-side. Do not rely on the dispatcher duck-typing `error.statusCode`. Add a test asserting that a non-404 `ServiceError` does **not** surface its internal message.

---

### Task 7: Retire dead code and update the baseline

**Files:**

- Modify: `docs/superpowers/notes/2026-07-26-layering-violations.md`
- Delete: any module left with no importers

Record the new ESLint warning count (97 at the start of this sub-project) and which files were cleared. Confirm no adapter in `server/api/**` still imports `#server/db` for the six endpoints, and that `handlers.ts` retains database imports only for the annotations and sync-events repositories, which sub-project 3 owns.

---

## Exit Criteria

1. `npx tsc --noEmit` exits 0.
2. Both Vitest projects report `success: true` via the JSON reporter.
3. All seven characterization snapshots (six endpoints + MCP performance) are byte-identical to their committed versions, except where a task explicitly sanctioned a change.
4. None of the six endpoints imports `#server/db` or a Drizzle table.
5. The ESLint warning count is below 97 and the baseline document records the new number.
6. A non-404 `ServiceError` cannot leak its internal message through the MCP boundary, proven by test.
7. Chunking, concurrency bounds and `53200` handling survive the move, with the same constant values.

## Known Intentional Differences (do not re-litigate per endpoint)

- **Window arithmetic**: sub-project 1 moved from local-calendar (`Date#setDate`) to UTC (`subtractDaysIso`). Equivalent on this stack; diverges only across a DST transition inside the window. Reuse `subtractDaysIso`.
- **String-typed sums**: Postgres `SUM()` returns bigint, which `postgres-js` maps to a string, while empty aggregates yield numeric `0`. This is frozen deliberately in the REST snapshot. Preserve it; do not normalize.
- **`parseCursor`** gates on `Number.isFinite` only, so `"1.5"` and extreme magnitudes still reach the query. Pre-existing and safe with `postgres-js`; tighten only if you touch pagination.
