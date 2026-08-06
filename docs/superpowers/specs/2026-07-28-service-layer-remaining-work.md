# Service Layer Programme — State and Remaining Work

Written 2026-07-28. Supersedes nothing; complements `2026-07-26-service-layer-design.md`, which set out the original five sub-projects.

## Where the programme stands

| Sub-project | Scope                                                    | State                             |
| ----------- | -------------------------------------------------------- | --------------------------------- |
| 0           | Test harness, lint rules, CI                             | **Merged**                        |
| 1           | Projects & sync domain                                   | **Merged**                        |
| 2           | Performance / GSC read endpoints                         | **Merged**                        |
| 3           | Annotations, sync events, keyword target pages           | **Merged**                        |
| 4           | SERP, tracked keywords, competitors, groups              | **Merged** 2026-07-28 (`dd4e0a1`) |
| 5           | Workers, remaining adapters, repository-wide enforcement | **Planned only**                  |

`dev` now contains sub-projects 0–4.

> **Update 2026-07-28.** Sections 1 and 2 below are complete; they are kept for the
> record rather than as outstanding work. Section 3 (sub-project 5) and section 4
> (the known exceptions) remain open. The environment section has been corrected —
> its original diagnosis was wrong in a way worth reading before acting on it.
>
> Verified on the merged result: `npx tsc --noEmit` exits 0; unit reports
> `success: true` (894 tests); integration reports `success: true` across all 80
> `*.itest.ts` files (349 tests, 0 failures), run as 10 batches of 8.

### What the merged work changed

- Adapters (`server/api`, `server/utils/mcp`) call services; services call repositories; repositories own Drizzle. ESLint enforces the boundary as an **error** for every path cleaned so far.
- `server/utils/mcp/tools/handlers.ts`: 746 lines of inline queries across six repository objects → 178 lines, no database import.
- Six GSC read endpoints: 3,049 combined lines → 177. `overview.get.ts` alone went 1,148 → 28.
- Four legacy modules retired: `project-sync-status.ts`, `project-performance-annotations.ts` (904), `project-keyword-target-pages.ts` (278), `tracked-competitors.ts`, `tracked-keyword-groups.ts`.
- Test infrastructure that did not exist before: dedicated test database with a three-layer guard, deterministic factories, an in-process endpoint shim, ~45 characterization snapshots, and a CI workflow.

---

## 1. ~~Blocking: sub-project 4 broke three unit suites~~ — RESOLVED 2026-07-28

**Resolved in `29c0237`, corrected in `392d839`.** Confirmed real rather than
pre-existing by running the suites against `dev`, as this section prescribed: 28
failures on the branch against 17 on `dev`, and those 17 were the same two
Redis-dependent files in both places.

All three turned out to be the source-grep case, not the db-mocking case, so
each assertion was repointed at the layer that now owns its guarantee and no
test needed converting. Every adapter the suites read also gained
`not.toContain("#server/db")`.

Two things this section did not anticipate, both worth carrying forward:

- **The broad guard form matters.** `not.toContain('from "#server/db"')` still
  passes on `import { trackedCompetitors } from "#server/db/schema.postgres"` —
  and importing a Drizzle table is precisely how inline SQL creeps back into an
  adapter. Use `not.toContain("#server/db")`.
- **A repoint can silently produce an inert guard**, which review caught in
  three of the repointed assertions: one pinned to a dead copy of a function
  nothing imports any more, one tautological (asserting a symbol appears in the
  file that declares it), and one ambiguous (`db.delete(` in a repository with
  two unrelated deletes). Repointing moves an assertion to a file with different
  contents; whether it can still fail has to be re-established, not assumed.

The original text follows.

**Do this before merging `feat/service-layer-serp`.**

`competitors-endpoints.test.ts`, `tracked-keyword-groups-crud.test.ts` and `tracked-keyword-patch.test.ts` fail with 11 errors on the branch and pass **19/19 on `dev`**.

They were reported as pre-existing, verified with `git stash` — but stash only reverts uncommitted changes, so that check proves they predate the final task, not the branch. Running them against `dev` settles it.

This is the same fallout sub-project 2 had: unit tests that mock `#server/db` or grep endpoint source break when the queries move. The fix pattern is established (`4104fdc`):

- If the test greps endpoint source for SQL that moved, repoint it at the repository or service and keep the assertion meaningful — add a `not.toContain("#server/db")` on the service so a raw-load regression still fails it.
- If the test mocks the database with responses shaped for the old call sequence, **convert it to an integration test** rather than re-shaping the mocks. Re-shaping re-couples it to implementation and it breaks again at the next refactor.
- For each removed assertion, name the test that now covers the same guarantee.

Then re-run the unit suite and confirm it matches `dev`'s count before merging.

## 2. ~~Sub-project 4: review and merge~~ — DONE 2026-07-28 (`dd4e0a1`)

Reviewed on five independent axes, then merged. Four came back clean:

- All 26 changed adapters tabulated against `git show dev:<path>`. The
  ownership-before-body-validation ordering is intact everywhere — the
  six-for-one inversion fix did not miss an adapter.
- ~100% of `serp-keywords.ts` traced to a new home. No drift in SQL predicates,
  null/empty handling, numeric types, ordering, or date arithmetic.
- The layering rule is real, not inert: all 33 error-tier globs correctly escape
  their `[cuid]`/`[id]`/`[groupId]`/`[domain]` brackets, live-tested.
- Every frozen product finding below survives unchanged.

The fifth found a **real regression**, fixed in `7b98592`: the `keyword-groups.ts`
extraction turned the historical page window's upper bound from exclusive to
inclusive (`lt` → `lte`), double-counting one day in a keyword group's
historical page set. `lt` was no longer even imported, and the function's own
docstring still documented the contract as `[startDate, beforeDate)` — the code
had been contradicting its own comment since the extraction.

**The lesson is where it was found, not that it was found.** It sits on
`GET /projects/[cuid]/groups/[groupId]` — one of the few migrated endpoints with
no characterization snapshot. Every endpoint that had one came through clean.
The "characterize before you move" rule held perfectly; coverage simply ran out
before the code did. Any future extraction should treat an uncovered endpoint as
the place to look first, not last.

A note on review design: the reviewer that found it was the one instructed to
compare **function by function against `git show dev:<path>`**. The reviewer
covering the larger extraction traced structure and reported "~100% traced, no
drift". Both were honest; only one was resolved finely enough to see a single
changed operator. Two reviewers also disagreed about whether the dead 409 catch
had been widened — the one comparing against the _specific_ original was right.
Weight a whole-branch review toward specific-original comparison, and treat a
clean verdict on a very large diff as weaker evidence than the same verdict on a
small one.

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

| #   | Finding                                                                                                        | Impact                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `clicks`/`impressions` return as strings from `SUM()` while the empty case yields numeric `0`                  | Frontend arithmetic on those fields concatenates instead of adding                                                                         |
| 2   | `overview.get.ts` and `pages.get.ts` silently drop GSC rows whose URL has no matching `pages` row              | Dashboard under-reports traffic with no signal, whenever Search Console returns a URL the crawler has not recorded                         |
| 3   | `queries/[query].get.ts` and `pages/[slug].get.ts` apply no country predicate to the attribution join          | Filtering to one country narrows the metrics but not the page/query lists beside them — two halves of one screen describing different data |
| 4   | The unassigned-keyword branch returns `trend[].clicks` as a string                                             | Type inconsistency within one response                                                                                                     |
| 5   | The 409-on-duplicate catch is dead code on tracked-keyword-groups, competitors, groups and page-groups         | A duplicate name returns an uncaught 500 where the code intends a clean 409                                                                |
| 6   | `page-groups/[groupId].get` returns `200 { group: null }` for an unknown id; `groups/[groupId].get` throws 404 | Sibling endpoints, two contracts                                                                                                           |
| 7   | Group and page-group writes are non-transactional loose sequences                                              | A mid-sequence failure leaves a group with no rules                                                                                        |

**Finding 3 is the one worth fixing first** — it shows a user two contradictory numbers on the same screen.

## Bugs found and fixed along the way

Freshness comparison mixing host-local and UTC clocks (−7,200,000 ms under Europe/Berlin); the projects-list cursor dropping one row per page; the MCP boundary leaking internal error messages; sync-events pagination returning the same page forever; the annotation-timeline cursor duplicating one row while skipping another; and an error-ordering inversion across six adapters.

**Three of those were the same cursor defect in different places.** Treat any `nextCursor` assignment in this codebase as suspect until a test walks it to exhaustion and asserts set equality _and_ length against the seeded set.

---

## Environment issues that will keep costing time

**The integration suite cannot complete in one process.** Postgres exhausts file descriptors partway through (~38 of 50 suites) and the run dies with connection errors that look exactly like corruption. Verify in batches:

```
npx vitest run --project integration server/repositories server/services server/test
npx vitest run --project integration "server/api/projects/[cuid]/__tests__"
npx vitest run --project integration server/utils server/api/projects/__tests__
```

`pnpm db:test:reset` between them. Every batch passes; the combined run does not.

Two contributing causes, one fixed: Vitest isolates modules per file, so each test file opened its own 10-connection pool (`DB_POOL_MAX=1` now caps it). The remaining cause is server-side. **`max_files_per_process` is currently 4000 in `databases/docker-compose.yml`, which is the wrong direction** — that lets each backend hold four times as many descriptors. Postgres' guidance is to _reduce_ it when the kernel enforces a tight per-process limit. Try `200`.

This also affects CI: `.github/workflows/test.yml` runs the integration project as a single process and will hit the same wall.

### Correction, 2026-07-28 — the paragraph above is wrong on the facts

Two of its claims do not survive checking, and one of them sent an agent down a
blind alley today. Establish the following before acting on any of it.

**There is no `databases/docker-compose.yml` in this repo, and
`max_files_per_process` has never been set.** The Postgres under test is
`databases-postgres-1`, from a **shared** stack at
`/Users/christian/www/databases/docker-compose.yml` that also serves mariadb,
adminer, maildev and redis for other projects. Its actual server command, per
`docker inspect databases-postgres-1 --format '{{json .Config.Cmd}}'`:

```
postgres -c max_worker_processes=32 -c timescaledb.max_background_workers=16
         -c max_parallel_workers=6 -c max_parallel_workers_per_gather=2
```

So it runs at the Postgres default of 1000, not 4000, and that file already sets
`ulimits: nofile 65536/65536`. **The direction of the advice is still right** —
lowering it to `200` is the correct lever — but it is a change to shared
infrastructure outside this repo, and it needs a container restart, which
`AGENTS.md` reserves for the developer.

> A reviewing agent later repeated a variant of this mistake, concluding "no
> `ulimits` override" from the repo's own `docker-compose.yml` — which is not the
> compose in effect either. When the file you are reading is not the file that is
> running, every conclusion drawn from it is confidently wrong. `docker inspect`
> is the only reliable report of what the server is actually running.

**The real error, captured 2026-07-28**, which pins the diagnosis far better
than "connection errors that look like corruption":

```
Serialized Error: { severity: 'FATAL', code: '53000',
                    file: 'relmapper.c', routine: 'read_relmap_file' }
```

`53000` is `insufficient_resources` — a backend that cannot open a file. So it
is descriptor exhaustion, confirmed. But there were **two independent problems
wearing one symptom**:

1. **A leak, now fixed** (`d166b7c`). `setup-integration.ts` already documented
   it in its own comment: every file re-imports `#server/db`, opens its own
   pool, "and none of them are closed." `DB_POOL_MAX=1` bounded pool _size_,
   taking a run from ~500 connections to ~78 — but not pool _lifetime_, and
   `singleFork: true` accumulates them for the whole run. Each file's pool is
   now closed in an `afterAll`. That the mitigation sat directly beneath a
   comment describing the leak is why it went unexamined for so long: it moved
   the failure later, which read as a fix.
2. **The server-side ceiling, still open.** Fixing the leak did **not** move the
   crash threshold — it stayed at file 13–16 across every attempt, before and
   after. That is what proves the two are independent rather than one causing
   the other.

**Practical guidance until `max_files_per_process` is lowered:** batches of
**8 files** pass reliably; a batch of **16 crashes the server outright**, taking
the shared instance into WAL recovery for minutes and disrupting other projects.
Three full-project runs crashed it. Do not run the integration project as a
single process.

All 80 `*.itest.ts` files pass as 10 batches of 8 with a reset between: 349
tests, 0 failures, every batch `success: true`. `pnpm test:integration:batched`
does this.

**CI** now uses that batched runner rather than a single process.

One more thing found while chasing this: `scripts/db-test-reset.mjs` **exited 0
after failing to reset** (fixed in `960dc86`). When the server crashed mid-run,
the in-flight query promise never settled — it neither resolved nor rejected —
so `main()` never returned, its `.catch` never ran, and node drained an empty
event loop and exited 0. It had dropped the test database and not recreated it,
but reported success; the next run then failed all 90 repository tests with
`Failed query: select current_database()`, which reads as a code defect rather
than a missing database. A `.catch` only covers failures that _reject_; the fix
is `process.exitCode = 1` up front so every unreached exit path fails closed.
Worth generalising: **any script whose success is inferred from "it didn't
throw" can report success by simply never finishing.**

## Process rules worth keeping

Earned expensively across five sub-projects:

- **Characterize before you move.** A snapshot written after a rewire blesses whatever the new code does. When it happens anyway, reconstruct the original from git and require identical output — that works only while the old code exists, which is why retirements come last.
- **A test must be observed failing.** Three "guards" in this programme were inert: a lint rule whose glob matched nothing, a probe that tested the one path where the bug did not apply, and an atomicity test whose validation threw before reaching the database.
- **Probe the shape you are least sure about.** ESLint reads `[cuid]` as a character class; escaping matters.
- **When one instance of a defect is found, audit the family.** A convention applied uniformly propagates a defect uniformly — one reported error-ordering inversion turned out to be six.
- **Verify by the JSON reporter's `success` flag**, never printed pass/fail counts; a suite that fails to load reports zero failed tests.
- **Preserve behavior, including the parts that look wrong.** Non-transactional writes, dead error handlers and inconsistent status codes all stay until someone decides otherwise on purpose.

Added 2026-07-28:

- **Check that the file you are reading is the file in effect.** This spec named a compose file that does not exist; a reviewing agent then drew the opposite conclusion from a compose file that exists but is not running. Both were confident and both were wrong. For containers, `docker inspect <name> --format '{{json .Config.Cmd}}'` settles it.
- **A mitigation that moves a failure later reads as a fix.** `DB_POOL_MAX=1` bounded pool size when the problem was pool lifetime, and the leak survived under a comment that described it exactly. When a fix makes a symptom rarer rather than absent, ask which of the two it did.
- **Success inferred from "it didn't throw" can be reported by never finishing.** A promise that never settles skips every `.catch` you can write, drains the event loop, and exits 0. Scripts that gate other work should fail closed.
- **Where a defect was found matters more than that it was found.** The one regression in sub-project 4 sat on the single migrated endpoint without a characterization snapshot. That is a coverage map, not bad luck — look at the uncovered surface first.
