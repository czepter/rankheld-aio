# Service Layer Sub-Project 3: Annotations & Keyword Targets — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the annotations, sync-events, MCP context-upsert and keyword-target-page logic onto the service layer, retire the last `#server/db` imports from the adapters this programme owns, and flip the layering ESLint rules from warn to error.

**Architecture:** Unchanged: adapters (`server/api`, `server/utils/mcp`) → services (`server/services`) → repositories (`server/repositories`) → Drizzle. Copy the conventions from sub-projects 1 and 2 rather than inventing new ones.

**Tech Stack:** Nuxt 4 / Nitro (h3 1.15), Drizzle ORM + `postgres-js`, TimescaleDB, Vitest 3.2, pnpm 10.

## Global Constraints

- **NEVER connect to `DATABASE_URL`.** An agent-run script deleted the development database on 2026-07-27 by assigning `process.env.DATABASE_URL` and then importing `#server/db` — ESM hoisting meant the pool was already open against the real database, and there was no backup. Use `AGENT_DATABASE_URL` (SELECT-only). See `AGENTS.md`.
- Package manager is **pnpm**. `npx tsc --noEmit` must exit 0 before every commit.
- **Every committed characterization snapshot stays byte-identical** unless a task explicitly sanctions the change. `git diff --stat -- '*.snap'` is the gate; a moved snapshot means behavior moved.
- Verify suites with the JSON reporter's `success` flag, never printed counts — a suite that fails to _load_ reports zero failed tests on a red run.
- **A boundary test must be able to fail.** Sabotage the code, observe the failure, revert, observe the pass. Three non-discriminating tests shipped across sub-projects 1–2 before this rule was enforced.
- **Probe every lint rule with a file that violates it in every way the layer forbids.** One rule shipped silently inert (unescaped `#` in a gitignore-style glob); another banned table imports while leaving the connection reachable.
- The shared Postgres has crashed under file-descriptor exhaustion a dozen times. `58P02`, TRUNCATE failures, or "not yet accepting connections" are environmental: `pnpm db:test:reset`, retry (sometimes twice), report. Never work around it in code.
- `dev` is the integration branch. Branch: `feat/service-layer-annotations`, based on `dev`.

## Inherited Interfaces

Everything from sub-projects 1–2, notably `ServiceError`, `requireOwnedProject`, `server/services/projects/*`, `server/services/performance/*`, and the repositories under `server/repositories/`. Conventions: `import * as repo from ...` (no barrels); services take `userId` first and enforce ownership; services accept `now: Date = new Date()` last; repositories return rows only; adapters own wire formatting and `ServiceError` translation.

## Scope

| Component                                                                                                                                    | Size       | Notes                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------- |
| `server/utils/project-performance-annotations.ts`                                                                                            | 904 lines  | Already service-shaped — relocate and extract its queries, do not redesign |
| `server/utils/project-keyword-target-pages.ts`                                                                                               | 278 lines  | Same                                                                       |
| `handlers.ts` `annotationRepository`                                                                                                         | ~230 lines | 5 methods                                                                  |
| `handlers.ts` `syncEventRepository`, `projectContextRepository` (upsert), `keywordTargetPageRepository`                                      | —          | The last MCP repositories                                                  |
| `server/api/projects/[cuid]/annotations.get.ts`, `annotations.post.ts`, `annotations/timeline.get.ts`, `annotations/[annotationCuid].put.ts` | —          | REST annotation surface                                                    |
| `server/api/projects/[cuid]/queries/[query]/target-page.patch.ts`, `target-page.delete.ts`                                                   | —          | Target-page writes                                                         |

`queries.get.ts` and `queries/[query].get.ts` import `project-keyword-target-pages` and were already characterized in sub-project 2 — **their snapshots protect this sub-project's change to them for free.**

---

### Task 1: Characterize the annotation and target-page surface

**Files:** one `*.characterization.itest.ts` per endpoint, plus one for the MCP annotation tools.

Write these BEFORE moving any logic. Cover:

- `annotations.get.ts`, `annotations/timeline.get.ts` (reads)
- `annotations.post.ts`, `annotations/[annotationCuid].put.ts` (writes — snapshot the response AND assert the persisted row)
- `target-page.patch.ts`, `target-page.delete.ts` (writes)
- the MCP tools `rankheld_get_annotation_timeline`, `rankheld_get_measure_board`, `rankheld_create_annotation`, `rankheld_update_annotation`, `rankheld_set_keyword_target_page`, `rankheld_list_sync_events`

Write-endpoint characterization differs from read: snapshot the response, then query the database and assert the row that was written, including which fields were defaulted. A write refactor can return the right JSON while persisting something subtly different.

Requirements per snapshot: pin the clock with `vi.useFakeTimers({ toFake: ["Date"] })`; seed rows on both sides of any window boundary; sort before snapshotting; normalize only creation-derived values; add a non-vacuous 404 case; **eyeball every generated snapshot against the fixture before committing** and recompute at least one derived value by hand.

Annotations have link tables (`performance_annotation_keywords`, `performance_annotation_pages`). Cover an annotation with both links populated, and confirm `server/test/harness.ts`'s TABLES list includes them.

The MCP tools take `{ input, auth }` where `auth` is an `McpRequestAuth`; `createRankheldMcpToolHandlers()` returns functions keyed by tool name. Copy the shape from `server/utils/mcp/tools/__tests__/projects.characterization.itest.ts`.

Commit per endpoint.

---

### Task 2: Annotation, sync-event and target-page repositories

**Files:** `server/repositories/annotation.repo.ts`, `server/repositories/sync-event.repo.ts`, `server/repositories/keyword-target-page.repo.ts`, and an upsert method on `server/repositories/mcp-project-context.repo.ts`.

Derive the method list from what the endpoints and `project-performance-annotations.ts` actually run — inventory first, list the methods in your report, then write them. Repositories return rows only.

Annotation writes span three tables (the annotation plus its keyword and page links). Keep each write atomic: if the existing code wraps them in a transaction, preserve that; if it does not, report it rather than adding one — an added transaction changes failure behavior and the snapshot will not catch it.

Any date-ranged query over a hypertable keeps its bound in SQL. Any raw `MAX`/`MIN` over a `timestamp` column decodes with `.mapWith(column)`.

---

### Task 3: Annotations service

**Files:** `server/services/annotations/*.ts`; modify `server/utils/project-performance-annotations.ts` only to the extent of relocating it.

That module is 904 lines and already service-shaped. **Relocate it and swap its queries for repository calls. Do not redesign it.** Its pure helpers (`calculatePositionDelta`, `summarizeAnnotationStatus`, `buildAnnotationEvaluationWindow`, `buildAnnotationResponse`, …) move unchanged.

Split into focused modules if any file would exceed ~300 lines — a reviewer cannot verify more than that against the original.

Add `now: Date = new Date()` where the module computes evaluation windows, and prove the injection with a discriminating test (fixture inside the injected window but outside the real one, plus the sabotage-and-revert proof).

---

### Task 4: Rewire the REST annotation endpoints

Four endpoints onto the service. Each keeps only session, params, `ServiceError` → `createError` translation, and serialization. Gate: the Task 1 snapshots stay byte-identical, and `rg -n "#server/db|schema.postgres"` returns nothing for each rewired file. Commit per endpoint.

---

### Task 5: Rewire the MCP repositories, with explicit error translation

Move `annotationRepository`, `syncEventRepository`, `projectContextRepository` (upsert) and `keywordTargetPageRepository` onto services.

**The `ServiceError` message leak is already fixed — route new translation through the existing helper.** Sub-project 2 closed it in commit `1141855` via `server/utils/mcp/error-boundary.ts`.

Note what that work corrected, because earlier notes (including this plan's first draft) had it wrong: the leak path for **tool calls** is `wrapTool`'s catch in `server/utils/mcp/sdk/tool-wrapper.ts`, which swallows tool errors into `{ isError: true }` and never rethrows — so `server/api/mcp/index.post.ts` only ever sees resource-path errors. A fix confined to `index.post.ts` would have left every tool leaking while appearing handled. Both boundaries now share `error-boundary.ts`.

Your obligation here is narrower: every `ServiceError` this sub-project introduces must pass through that helper, and no adapter may reintroduce a bare `error.message` passthrough. Add a test asserting a non-404 `ServiceError` raised from an annotations service does not surface its internal message to the client, and prove the test can fail (disable the translation, watch it fail, restore it).

After this task, `server/utils/mcp/tools/handlers.ts` must import no Drizzle tables and no `#server/db`.

---

### Task 6: Keyword target pages

Extract `server/utils/project-keyword-target-pages.ts` into a service plus repository, and rewire `target-page.patch.ts`, `target-page.delete.ts`, and the two sub-project 2 query endpoints that import it. Those two have snapshots from sub-project 2 — they must stay byte-identical, which is free regression coverage for this change.

---

### Task 7: Retire, flip the lint rules to error, update the baseline

- Delete any module left with no importers (`project-performance-annotations.ts`, `project-keyword-target-pages.ts` if fully absorbed). Prove no importers remain first.
- **Flip the layering rules from `warn` to `error` — but only over the paths sub-projects 1-3 actually cleaned.** A repository-wide flip fails the build on day one, and sub-project 2's audit shows why: of the 43 files still carrying warnings, only 3 belong to this sub-project. 18 are SERP/tracked-keyword (deferred to sub-projects 4-5 by the design spec) and **22 are unplanned entirely** — OAuth and GSC connections, CWV, SSE events, keyword and page groups, admin, MCP consents. The 99-file baseline was taken before anyone asked which files it contained.

  So: add a narrowly-scoped `error`-level block listing the directories this programme owns (the project, performance and annotation adapter paths), and leave the repository-wide rule at `warn`. Do **not** flip globally with an ignore list covering half the surface — that makes the boundary look enforced while exempting most of it, which is worse than an honest warning.

  Record in the baseline document exactly which paths became errors and which remain warnings, with their owners.

- Update `docs/superpowers/notes/2026-07-26-layering-violations.md` with the final count and the date the rules became errors.
- Update `docs/superpowers/notes/2026-07-26-sub-project-0-followups.md`: close what this sub-project fixed, and leave the open product findings (string-typed sums; the `topPages` / `pages.get.ts` URL-match drops; the missing country predicate on the attribution query; the string-typed `clicks` in the unassigned-keyword branch) clearly marked as deliberate, unfixed, and frozen in snapshots.

---

## Exit Criteria

1. `npx tsc --noEmit` exits 0.
2. Both Vitest projects report `success: true` via the JSON reporter.
3. Every characterization snapshot across all three sub-projects is byte-identical, except where a task explicitly sanctioned a change.
4. No file under `server/api/**` or `server/utils/mcp/**` imports `#server/db` or a Drizzle table.
5. The layering ESLint rules are **errors**, and the build is clean under them.
6. A non-404 `ServiceError` cannot leak its internal message through the MCP boundary, proven by test.
7. `server/utils/project-performance-annotations.ts` and `server/utils/project-keyword-target-pages.ts` are gone or reduced to pure helpers with no database access.

## Open Product Findings (carry forward, do not fix silently)

These are frozen in snapshots. Fixing any of them is a deliberate decision with a sanctioned re-record:

1. `clicks`/`impressions` return as strings from `SUM()` while empty aggregates yield numeric `0`.
2. `overview.get.ts` and `pages.get.ts` silently drop GSC rows whose URL has no matching `pages` row — clicks vanish from the response with no signal.
3. `queries/[query].get.ts` and `pages/[slug].get.ts` apply no country predicate to the attribution query, so a country filter narrows the metrics but not the lists beside them.
4. The unassigned-keyword branch of `queries/[query].get.ts` returns `trend[].clicks` as a string.
