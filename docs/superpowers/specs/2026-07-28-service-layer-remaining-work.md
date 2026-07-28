# Service Layer Programme — State and Remaining Work

Written 2026-07-28. Supersedes nothing; complements `2026-07-26-service-layer-design.md`, which set out the original five sub-projects.

## Where the programme stands

| Sub-project | Scope | State |
|---|---|---|
| 0 | Test harness, lint rules, CI | **Merged** |
| 1 | Projects & sync domain | **Merged** |
| 2 | Performance / GSC read endpoints | **Merged** |
| 3 | Annotations, sync events, keyword target pages | **Merged** |
| 4 | SERP, tracked keywords, competitors, groups | **Code complete, not merged** — 56 commits on `feat/service-layer-serp` |
| 5 | Workers, remaining adapters, repository-wide enforcement | **Planned only** |

`dev` currently contains sub-projects 0–3. Sub-project 4 sits on its branch with one blocking defect (below).

### What the merged work changed

- Adapters (`server/api`, `server/utils/mcp`) call services; services call repositories; repositories own Drizzle. ESLint enforces the boundary as an **error** for every path cleaned so far.
- `server/utils/mcp/tools/handlers.ts`: 746 lines of inline queries across six repository objects → 178 lines, no database import.
- Six GSC read endpoints: 3,049 combined lines → 177. `overview.get.ts` alone went 1,148 → 28.
- Four legacy modules retired: `project-sync-status.ts`, `project-performance-annotations.ts` (904), `project-keyword-target-pages.ts` (278), `tracked-competitors.ts`, `tracked-keyword-groups.ts`.
- Test infrastructure that did not exist before: dedicated test database with a three-layer guard, deterministic factories, an in-process endpoint shim, ~45 characterization snapshots, and a CI workflow.

---

## 1. Blocking: sub-project 4 broke three unit suites

**Do this before merging `feat/service-layer-serp`.**

`competitors-endpoints.test.ts`, `tracked-keyword-groups-crud.test.ts` and `tracked-keyword-patch.test.ts` fail with 11 errors on the branch and pass **19/19 on `dev`**.

They were reported as pre-existing, verified with `git stash` — but stash only reverts uncommitted changes, so that check proves they predate the final task, not the branch. Running them against `dev` settles it.

This is the same fallout sub-project 2 had: unit tests that mock `#server/db` or grep endpoint source break when the queries move. The fix pattern is established (`4104fdc`):

- If the test greps endpoint source for SQL that moved, repoint it at the repository or service and keep the assertion meaningful — add a `not.toContain("#server/db")` on the service so a raw-load regression still fails it.
- If the test mocks the database with responses shaped for the old call sequence, **convert it to an integration test** rather than re-shaping the mocks. Re-shaping re-couples it to implementation and it breaks again at the next refactor.
- For each removed assertion, name the test that now covers the same guarantee.

Then re-run the unit suite and confirm it matches `dev`'s count before merging.

## 2. Sub-project 4: review and merge

After the unit suites are green:

1. Whole-branch review (Opus). Weight it toward: the two large extractions (`serp-keywords.ts` 965 lines → 15 modules; `keyword-groups.ts` 592), the non-transactional write sequences that were deliberately preserved, and whether the error-ordering audit missed any adapter.
2. Merge to `dev`; verify unit and integration (in batches) on the merged result.

## 3. Sub-project 5 — the remainder

Plan: `docs/superpowers/plans/2026-07-27-service-layer-sub-project-5-workers.md`.

Its first task is the architectural one: workers act with no user, but services take `userId` first and enforce ownership internally. They need a **branded, greppable system context** (`asSystem("gsc-backfill")`) rather than a duplicate set of unauthenticated services. Get that reviewed before the worker migrations depend on it.

Then: characterize the processors by observable effect (rows written, events emitted, job state) rather than by response; move the resilience machinery verbatim (chunking, retry/backoff, DataForSEO status guards, in-flight dedup, the abandoned-task sweep); rewire one processor per commit.

It also absorbs ~6 adapters that belong to no planned sub-project — GSC OAuth and connections, CWV, the SSE events stream, sitemaps, admin, MCP consents. A repository-wide flip to `error` is impossible while they still import the database.

## 4. Known exceptions that will not clear on their own

- **`server/api/admin/dataforseo/tracked-keywords/[id].patch.ts`** is admin-only and id-based, with no project owner to resolve, so `requireOwnedProject` does not fit. Characterized but deliberately not rewired; `serp-keywords.ts` survives because of it. Either give it an admin-context service or document it as a permanent exception.
- **`groups/index.get.ts` and `page-groups/index.get.ts`** are a half-finished, unowned migration front still importing `keyword-groups.ts` and `keyword-group-list-metrics.ts`. Nobody scheduled them. They need an owner before those modules can retire.

---

## Open product findings — real, deliberate, unfixed

Each is frozen in a characterization snapshot, so none can drift silently. Fixing any is a separate decision requiring a sanctioned re-record.

| # | Finding | Impact |
|---|---|---|
| 1 | `clicks`/`impressions` return as strings from `SUM()` while the empty case yields numeric `0` | Frontend arithmetic on those fields concatenates instead of adding |
| 2 | `overview.get.ts` and `pages.get.ts` silently drop GSC rows whose URL has no matching `pages` row | Dashboard under-reports traffic with no signal, whenever Search Console returns a URL the crawler has not recorded |
| 3 | `queries/[query].get.ts` and `pages/[slug].get.ts` apply no country predicate to the attribution join | Filtering to one country narrows the metrics but not the page/query lists beside them — two halves of one screen describing different data |
| 4 | The unassigned-keyword branch returns `trend[].clicks` as a string | Type inconsistency within one response |
| 5 | The 409-on-duplicate catch is dead code on tracked-keyword-groups, competitors, groups and page-groups | A duplicate name returns an uncaught 500 where the code intends a clean 409 |
| 6 | `page-groups/[groupId].get` returns `200 { group: null }` for an unknown id; `groups/[groupId].get` throws 404 | Sibling endpoints, two contracts |
| 7 | Group and page-group writes are non-transactional loose sequences | A mid-sequence failure leaves a group with no rules |

**Finding 3 is the one worth fixing first** — it shows a user two contradictory numbers on the same screen.

## Bugs found and fixed along the way

Freshness comparison mixing host-local and UTC clocks (−7,200,000 ms under Europe/Berlin); the projects-list cursor dropping one row per page; the MCP boundary leaking internal error messages; sync-events pagination returning the same page forever; the annotation-timeline cursor duplicating one row while skipping another; and an error-ordering inversion across six adapters.

**Three of those were the same cursor defect in different places.** Treat any `nextCursor` assignment in this codebase as suspect until a test walks it to exhaustion and asserts set equality *and* length against the seeded set.

---

## Environment issues that will keep costing time

**The integration suite cannot complete in one process.** Postgres exhausts file descriptors partway through (~38 of 50 suites) and the run dies with connection errors that look exactly like corruption. Verify in batches:

```
npx vitest run --project integration server/repositories server/services server/test
npx vitest run --project integration "server/api/projects/[cuid]/__tests__"
npx vitest run --project integration server/utils server/api/projects/__tests__
```

`pnpm db:test:reset` between them. Every batch passes; the combined run does not.

Two contributing causes, one fixed: Vitest isolates modules per file, so each test file opened its own 10-connection pool (`DB_POOL_MAX=1` now caps it). The remaining cause is server-side. **`max_files_per_process` is currently 4000 in `databases/docker-compose.yml`, which is the wrong direction** — that lets each backend hold four times as many descriptors. Postgres' guidance is to *reduce* it when the kernel enforces a tight per-process limit. Try `200`.

This also affects CI: `.github/workflows/test.yml` runs the integration project as a single process and will hit the same wall.

## Process rules worth keeping

Earned expensively across five sub-projects:

- **Characterize before you move.** A snapshot written after a rewire blesses whatever the new code does. When it happens anyway, reconstruct the original from git and require identical output — that works only while the old code exists, which is why retirements come last.
- **A test must be observed failing.** Three "guards" in this programme were inert: a lint rule whose glob matched nothing, a probe that tested the one path where the bug did not apply, and an atomicity test whose validation threw before reaching the database.
- **Probe the shape you are least sure about.** ESLint reads `[cuid]` as a character class; escaping matters.
- **When one instance of a defect is found, audit the family.** A convention applied uniformly propagates a defect uniformly — one reported error-ordering inversion turned out to be six.
- **Verify by the JSON reporter's `success` flag**, never printed pass/fail counts; a suite that fails to load reports zero failed tests.
- **Preserve behavior, including the parts that look wrong.** Non-transactional writes, dead error handlers and inconsistent status codes all stay until someone decides otherwise on purpose.
