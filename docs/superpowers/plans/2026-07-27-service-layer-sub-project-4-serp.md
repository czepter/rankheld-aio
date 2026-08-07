# Service Layer Sub-Project 4: SERP, Tracked Keywords & Groups — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the SERP, tracked-keyword, competitor and group domains onto the service layer — the largest remaining block of adapter-level database access, ~22 endpoints and two modules totalling 1,557 lines.

**Architecture:** Unchanged: adapters (`server/api`, `server/utils/mcp`) → services (`server/services`) → repositories (`server/repositories`) → Drizzle. Copy the conventions from sub-projects 1–3; do not invent new ones.

**Tech Stack:** Nuxt 4 / Nitro (h3 1.15), Drizzle ORM + `postgres-js`, TimescaleDB, Vitest 3.2, pnpm 10.

## Global Constraints

- **NEVER connect to `DATABASE_URL`.** An agent-run script deleted the development database on 2026-07-27 by assigning `process.env.DATABASE_URL` and then importing `#server/db` — ESM hoisting meant the pool was already open. No backup existed. Use `AGENT_DATABASE_URL` (SELECT-only). Never assign `DATABASE_URL` in a script. See `AGENTS.md`.
- **NEVER start, stop or restart a container** — that is the developer's action, and it holds even when blocked. If the database is unavailable, stop and report.
- Package manager is **pnpm**. `npx tsc --noEmit` must exit 0 before every commit.
- **Characterize before you move.** Every endpoint gets a snapshot written _first_, and every snapshot stays byte-identical through the rewire. `git diff --stat -- '*.snap'` is the gate.
- Verify suites with the JSON reporter's `success` flag, never printed counts — a suite that fails to _load_ reports zero failed tests on a red run.
- **A boundary test must be able to fail.** Sabotage, observe the failure, revert, observe the pass. Four non-discriminating tests shipped across sub-projects 1–3 before this was enforced.
- **Probe every new lint rule** with a file violating it in every way the layer forbids.
- **Write endpoints are characterized twice**: snapshot the response AND assert the persisted row. This domain has many writes (tracked keywords, groups, competitors), so this rule does most of the work here.
- The shared Postgres exhausts file descriptors under load. Run tests in **small batches** with `pnpm db:test:reset` between them; a single-process full run does not complete.
- `dev` is the integration branch. Branch: `feat/service-layer-serp`, based on `dev` **after sub-project 3 merges**.

## Scope

| Module                                                                       | Lines | Notes                                                     |
| ---------------------------------------------------------------------------- | ----- | --------------------------------------------------------- |
| `server/utils/serp-keywords.ts`                                              | 965   | 31 queries; the largest remaining module                  |
| `server/utils/keyword-groups.ts`                                             | 592   | 15 queries; rule-matching plus metrics                    |
| `server/utils/tracked-competitors.ts`                                        | 148   | 5 queries                                                 |
| `server/utils/serp-import.ts`                                                | 291   | 6 queries; also called by workers — see the warning below |
| `server/utils/keyword-group-list-metrics.ts`                                 | 93    |                                                           |
| `server/utils/tracked-keyword-groups.ts`, `tracked-keyword-group-resolve.ts` | 158   |                                                           |
| `server/utils/serp-volume-pending.ts`                                        | 51    |                                                           |

Endpoints (~22): `rankings.get`, `serp-trend.get`, `tracked-keywords/*` (get, patch, snapshot, history), `tracked-keyword-groups/*` (index get/post, `[groupId]` get/patch/delete), `competitors/*` (index get/post, `[id].delete`, suggestions decline), `groups/*` and `page-groups/*` (index post, `[groupId]` get/put/delete), `pages/options.get`.

**`serp-import.ts` is shared with the worker processors** (`server/workers/processors/serp-*`). Workers are sub-project 5's scope and keep direct database access for now. When you extract it, the worker call sites must keep working unchanged — extract behind a service the workers can also call, or leave the worker path on the existing function and note it. Do not break the SERP pipeline to satisfy the layering rule.

---

### Task 1: Characterize the read endpoints

Snapshots for `rankings.get`, `serp-trend.get`, `tracked-keywords/[id].get`, `tracked-keywords/[id]/history.get`, `tracked-keyword-groups/index.get` and `[groupId].get`, `competitors/index.get`, `pages/options.get`.

Per endpoint: pin the clock with `vi.useFakeTimers({ toFake: ["Date"] })`; seed rows on both sides of any window boundary; sort before snapshotting; normalize only creation-derived values; add a non-vacuous not-owned case; **eyeball the snapshot against the fixture and recompute one derived value by hand** before committing. Commit per endpoint.

SERP data spans `serp_keywords`, `serp_daily_rankings` (check the real table names in `server/db/schema.postgres.ts`) and the keyword-volume tables — add factories for whatever the fixtures need, following the existing style in `server/test/factories.ts`.

---

### Task 2: Characterize the write endpoints

Snapshots for `tracked-keywords/[id].patch`, `tracked-keyword-groups/index.post`, `[groupId].patch`, `[groupId].delete`, `competitors/index.post`, `[id].delete`, `suggestions/[domain]/decline.post`, `groups/index.post`, `groups/[groupId].put`, `groups/[groupId].delete`, and the page-group equivalents.

**Snapshot the response AND assert the persisted rows**, including link/rule tables and any defaulted fields. A write refactor can return correct JSON while storing something subtly different — that is how link rows get silently dropped.

Note whether each write path is transactional today and record it. Sub-project 3 found REST and MCP annotation writes differing deliberately; preserve whatever you find rather than normalizing it.

---

### Task 3: SERP repositories

`serp-keyword.repo.ts`, `serp-ranking.repo.ts`, `keyword-group.repo.ts`, `page-group.repo.ts`, `competitor.repo.ts`, and whatever else the query inventory demands. **Inventory first, list the methods in your report, then write them** — do not build a generic query builder.

Rules that have already bitten this codebase:

- Every date range over a hypertable stays a **SQL bound**; filtering in JS Append-scans every chunk and fails with `53200 out_of_memory`.
- Raw `MAX`/`MIN` over `timestamp` columns decode with `.mapWith(column)`; a bare `new Date(string)` parses in host-local time (sub-project 1 measured −7,200,000 ms under Europe/Berlin).
- Repositories return rows only — no rounding, no `toISOString`, no computed fields.

---

### Task 4: Keyword-group and page-group services

`keyword-groups.ts` (592 lines) holds rule matching plus metrics. Relocate its pure matchers (`toMatcherRules`, `matchGroupQueries`, the rule-DTO builders) **unchanged**; only database calls become repository calls. Rewire the group and page-group endpoints. Gate on Task 1–2 snapshots.

---

### Task 5: SERP and tracked-keyword services

`serp-keywords.ts` (965 lines) is the largest module in the programme. Split the service into focused files (~300 lines max); a reviewer cannot verify more than that against the original. Its pure helpers — `buildSnapshotFromRanking`, `aggregateRankHistory`, `mergeRankAndClicksByDate`, `summarizeRankings` — move unchanged.

Thread an injectable `now` where windows are computed, and prove it with a discriminating test (fixture inside the injected window but outside the real one, plus sabotage-and-revert).

`recomputeSerpKeywordFrequency` and `createTrackedKeywords` are write paths — preserve their transactional shape exactly.

---

### Task 6: Competitors, MCP tools and the remaining endpoints

Extract `tracked-competitors.ts`; rewire the competitor endpoints. Check whether any MCP tool touches this domain and route it through `server/utils/mcp/error-boundary.ts` if so.

---

### Task 7: Retire and record

Delete modules with no importers (prove with `rg` first). Update `docs/superpowers/notes/2026-07-26-layering-violations.md` with the new count and which paths this sub-project cleared, and extend the scoped `error`-level ESLint block from sub-project 3 to cover the SERP adapter paths — **probing that the extended rule actually fires** before committing.

---

## Exit Criteria

1. `npx tsc --noEmit` exits 0.
2. Unit and integration suites report `success: true` (integration verified in batches).
3. Every characterization snapshot across all sub-projects is byte-identical, except where a task explicitly sanctions a change.
4. No endpoint in this sub-project's scope imports `#server/db` or a Drizzle table.
5. The scoped `error`-level lint block covers the SERP paths and has been probed.
6. The layering warning count is recorded, with owners for whatever remains.

## Carried Product Findings (do not fix silently)

Frozen in snapshots by earlier sub-projects; fixing any requires a sanctioned re-record: string-typed `clicks`/`impressions`; silent drops of GSC rows with no matching `pages` row (overview, pages); the missing country predicate on the query/page attribution join; string-typed `trend[].clicks` in the unassigned-keyword branch.
