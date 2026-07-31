# Sub-project 0 follow-ups

Carried out of the harness build (branch `feat/service-layer-harness`, 2026-07-26). Nothing here blocked
that branch; each item is either deferred by decision or belongs to a later sub-project.

## Product findings in pre-existing code

**`GET /api/projects` returns `clicks` and `impressions` as strings.** Postgres `SUM()` returns bigint and
`postgres-js` maps it to a string to avoid precision loss; the endpoint passes it through. `avgCtr` and
`avgPosition` are numbers because JS computes them. The bare-project path returns numeric `0`, so the type
varies by row. Any frontend arithmetic on `clicks` is string concatenation. Deliberately frozen in the
characterization snapshot — fixing it means re-recording that snapshot on purpose, with a note.

**Still OPEN after sub-project 1.** `server/repositories/gsc-daily.repo.ts`'s `sumMetricsByPropertyIds`
carries this forward deliberately (see its docstring): `clicks`/`impressions` stay `number | string` and are
not normalized, because doing so would silently change the wire contract the committed characterization
snapshot freezes. Not fixed here; still tracked for whichever sub-project decides to re-record that
snapshot on purpose.

**Host-timezone bug in `server/utils/project-sync-status.ts`** (merged to `dev` in d449923). The
`sql\`MAX(...)\`` aggregates come back as naive strings (`"2026-07-14 03:05:00"`), which `toDate()` feeds to
`new Date()` — parsed in host-local time — while `property.lastSyncAt` arrives as a driver-built `Date`.
Comparing them mixes two clocks, so on a UTC+2 machine a genuinely newer `gsc_daily.fetched_at` can lose to
an older `last_sync_at`. `latestSyncAt` can therefore report the wrong time or pick the wrong source.

**FIXED in sub-project 1.** The old module is retired; the replacement repositories
(`server/repositories/sync-job.repo.ts`, `server/repositories/gsc-daily.repo.ts`) route the raw `MAX(...)`
aggregate through `.mapWith(column)` on the corresponding typed Drizzle column, so the aggregate is decoded
with the exact same `PgTimestamp#mapFromDriverValue` logic as the typed column it's compared against —
both reads describe the same instant regardless of host timezone. Guarded by
`server/repositories/__tests__/timestamp-roundtrip.itest.ts`, which passes both under the integration
project's pinned `TZ=UTC` and under `TZ=Europe/Berlin` (verified directly as part of Task 7). The
characterization snapshot still gives no signal either way — it stays byte-identical whether the bug is
fixed or not, by design — so this regression test is what protects the fix.

## Cross-sub-project findings

**MCP list-projects pagination cursor off-by-one, found and fixed in sub-project 1** (commit `586c50d`,
`fix(mcp): stop dropping a project at every list-pagination boundary`). The cursor-based pagination in the
MCP project-list tool dropped one project at every page boundary. Found while serving project tools from
the service layer (commit `dfb9f2a`) and fixed alongside it. Recorded here since this document is where
cross-sub-project findings live, even though the fix itself landed as part of sub-project 1's own work
rather than as a followup from sub-project 0.

## Harness caveats for later sub-projects

**The endpoint mock only supports `event.headers`.** `server/test/endpoint.ts`'s `buildEvent` is proven
faithful only for endpoints that read headers alone (`index.get.ts` does). Sub-project 2 targets
`overview.get.ts`, `queries.get.ts`, `pages/[slug].get.ts` and others that use `getQuery`/`getRouterParam` —
`buildEvent` must be extended before their snapshots can be trusted. Nothing currently enforces this;
consider a throwing stub for the unsupported helpers so misuse fails loudly instead of silently returning
undefined.

**The unsorted-order snapshot is empirical, not contractual.** `index.get.ts` has no `ORDER BY`, so SQL
guarantees no ordering. With a truncated table and two fresh inserts, Postgres does a sequential heap scan
and returns insertion order reliably — but an added index, a planner change, or a larger fixture could flip
it. If it ever flakes, delete that snapshot rather than chasing it.

**The ESLint adapter rule matches exact specifiers only.** A relative `../../db` or a deeper
`#server/db/index` bypasses it. No alternate alias maps to that directory today (no `package.json#imports`;
`#server` comes from Nuxt layer aliasing), so real-world risk is low — but watch for those forms while
migrating.

**The unit project has no `DATABASE_URL` isolation.** Locally, unit tests inherit the real dev URL. That is
exactly how four misclassified tests silently wrote to the dev database for months (found and fixed in
Task 8). Only CI catches a recurrence, via its placeholder. Consider a unit setupFile forcing the dead
placeholder.

**Guards are suffix-based, not an allowlist.** Any `*_test` database on the shared instance is truncatable
by one typo. Pinning the expected database name would be stricter.

## Known-inert config

`vitest.config.ts` carries both `fileParallelism: false` (not honored per-project in Vitest 3.2.4) and
`poolOptions.threads.singleThread` (dead — Vitest 3 defaults to the `forks` pool). Only
`poolOptions.forks.singleFork` does the work. Harmless, but misleading to read.

## Dev-database residue

Two fixture rows exist in the **development** database's `user` table, written by tests before Task 8
reclassified them:

- `test-user-kpi-verify` (2026-07-18, predates this branch)
- `test-user-sync-events` (2026-07-26, written during the harness build by a then-misclassified unit test)

Neither has dependent projects. Left in place pending the owner's decision.

## Product findings from sub-project 2 (frozen, unfixed)

All three are captured in characterization snapshots. Each is real, each is
deliberately left as-is, and fixing any of them means a sanctioned snapshot
re-record rather than a silent change.

**GSC rows with no matching page are silently dropped.** `overview.get.ts` and
`pages.get.ts` both discard a `gsc_daily_page` row whose URL has no row in
`pages`. The clicks vanish from the response with no signal to the caller, so
the dashboard under-reports whenever Search Console returns a URL the crawler
has not recorded — redirects, parameterised URLs, newly discovered pages.

**The country filter does not reach the attribution query.**
`queries/[query].get.ts` and `pages/[slug].get.ts` apply no country predicate to
the ranking/query-attribution join. Filtering to one country narrows the trend
and summary metrics but not which pages or queries appear beside them, nor their
click volumes — so the two halves of the same screen describe different data.
Each endpoint has a dedicated test pinning this behavior down.

**A string where every sibling is a number.** The unassigned-keyword branch of
`queries/[query].get.ts` returns `trend[].clicks` as a raw SQL string.

## Fixed in sub-project 3

**MCP `list_sync_events` pagination cursor loop, found and fixed in sub-project 3**
(commit `d7c1a62`, `fix(mcp): stop repeating the same sync-events page
forever`). `listByProjectPaged` ordered `desc(id)` (newest first) but paged
with `gt(id, cursorId)` — "greater than" walks back toward the newest rows,
not forward toward older ones, so every page after the first re-served the
same rows forever and older events were never reachable. Same defect shape as
the projects-list cursor bug sub-project 1 fixed (commit `586c50d`). Fixed by
switching the repository filter to `lt(id, cursorId)` and computing
`nextCursor` from the last id on the returned page rather than the first
excluded row (`server/services/sync-events/mcp.ts`).

## Open product findings — still real, deliberate, unfixed, and snapshot-frozen

Sub-project 3 (this branch) did not touch any of the following. Each is
covered by a characterization snapshot recorded on purpose; fixing any of
them means a sanctioned re-record, not a silent behavior change, and none of
that happened here — `git diff --stat -- '*.snap'` is empty for this branch's
entire history.

- **String-typed `clicks`/`impressions` on `GET /api/projects`.** Postgres
  `SUM()` returns bigint, `postgres-js` maps it to a string, and the endpoint
  passes it through untouched; `avgCtr`/`avgPosition` are numbers. See
  "Product findings in pre-existing code" above — still open.
- **GSC rows with no matching page row are silently dropped**, in both
  `overview.get.ts` and `pages.get.ts`. See "Product findings from
  sub-project 2" above — still open.
- **The country filter never reaches the query/page attribution join**, in
  both `queries/[query].get.ts` and `pages/[slug].get.ts`. See "Product
  findings from sub-project 2" above — still open.
- **`trend[].clicks` is a raw SQL string in the unassigned-keyword branch**
  of `queries/[query].get.ts`. See "Product findings from sub-project 2"
  above — still open.

None of these are in scope for the annotations/target-page/MCP-handler work
this sub-project shipped. No owner is currently assigned to fix them.

## Fixed in sub-project 2

**The MCP internal-error leak is closed** (commit 1141855), via
`server/utils/mcp/error-boundary.ts`.

Worth recording precisely, because the earlier diagnosis in these notes was
wrong: for **tool calls** the leak path is `wrapTool`'s catch in
`server/utils/mcp/sdk/tool-wrapper.ts`, which swallows tool errors into
`{ isError: true }` and never rethrows — so `server/api/mcp/index.post.ts` only
ever sees resource-path errors. A fix confined to `index.post.ts`, as those
notes prescribed, would have left every tool leaking while appearing handled.
Both boundaries now translate through the shared helper.

## Product findings from sub-project 4 (SERP, frozen, unfixed)

All three are captured in characterization snapshots/itests recorded across
sub-project 4's tasks. Each is real, each is deliberately left as-is, and
fixing any of them means a sanctioned re-record rather than a silent
behavior change — `git diff --stat -- '*.snap'` is empty for this branch's
entire history, including Task 7.

**The 409-on-duplicate catch is dead code on `tracked-keyword-groups`,
`competitors`, `groups` and `page-groups` creation.** Each of these
`index.post.ts` adapters catches an insert error and inspects `error.code`
to translate a unique-constraint violation into a 409. But the error Drizzle
actually throws is a `DrizzleQueryError` wrapping the underlying Postgres
error — the Postgres error code lives on `error.cause.code`, not
`error.code` — so `error.code` is always `undefined` and the catch's `if`
never matches. A duplicate name therefore surfaces to the caller as an
uncaught 500 (or whatever the outer error boundary does with it), never the
clean 409 the code appears to promise. Found while characterizing the
competitors/groups endpoints in Tasks 1-2; confirmed still present and unfixed
by `tracked-keyword-group.repo.ts`'s and `tracked-competitor.repo.ts`'s
docstrings ("Throws the raw `DrizzleQueryError` on a duplicate... see the
frozen 409-dead-code finding from Task 2").

**`page-groups/[groupId].get` returns `200` with `group: null` for an
unknown id, while `groups/[groupId].get` throws `404` for the same shape of
request.** Two endpoints that do the same thing (look up one group by cuid,
scoped to the project) disagree on how to signal "not found" — a page-groups
client has to check a body field, a groups client has to catch a thrown
error. Neither is being unified here; each keeps its own frozen contract.

**Group and page-group writes are non-transactional loose sequences.**
Creating or updating a group's rules is a delete-then-insert (or
insert-group-then-insert-rules) pair of separate statements, not wrapped in
`db.transaction()` — matching the same shape `server/services/serp/writes.ts`
and `keyword-units.ts` already document for tracked-keyword writes. A
mid-sequence failure (e.g. the process dying between the rules delete and
the rules insert during a group update) can leave a group with no rules at
all rather than either its old or new rule set. Not fixed here, in keeping
with sub-project 4's mandate to relocate behavior unchanged, not repair it.

None of these are in scope for the SERP service-layer move this sub-project
shipped. No owner is currently assigned to fix them.

---

## Sub-project 5: findings from characterizing the workers (2026-07-28)

Found while freezing worker behaviour before the rewire. Each is pinned as-is
in `server/workers/processors/__tests__/*.characterization.itest.ts` — the
tests assert the buggy behaviour, so a rewire that "fixes" one on the way past
fails. That is deliberate: preserving behaviour through the move is the point,
and repairing any of these is a separate decision.

**`gsc-incremental` releases another job's lock.** It takes a Redis lock with
`SET ... NX` to stop two syncs of the same property running at once. When the
acquire *fails* — the case the lock exists for — the function returns
`{status: "skipped", reason: "lock_exists"}` through a `finally` block that
unconditionally `DEL`s the lock key. So the job that failed to acquire deletes
the lock the *running* job is still holding, and the next arrival acquires
freely. The dedup does not dedup. Note the failure is invisible in normal
operation: the skip path returns success, nothing errors, and the only symptom
is two syncs overlapping under load.

**`gsc-backfill` has no lock at all.** It constructs a `Redis` client at module
top level and never calls anything on it — dead code that reads, at a glance,
as if locking is handled. There is no in-flight dedup for concurrent backfills
of the same property and level. The rewire must not silently add one here for
symmetry, nor silently drop the (broken) one in `gsc-incremental`; both are now
pinned.

**`refreshProjectKeywordQueriesFromGsc` drops the target page it just computed.**
`server/utils/project-keyword-queries.ts` calls
`buildProjectKeywordQueryMetadata` to resolve `targetPageId`/`targetPageUrl`,
then inserts only `query`, `normalizedQuery`, `firstSeenDate` and
`lastSeenDate`. Both target-page columns stay `null` in `keyword_queries` even
when a page match was found. This one is not a worker bug — the helper is
shared — and it is the most likely of the three to be affecting real data
today.

No owner assigned to fix any of these.

### From characterizing the SERP processors (2026-07-28)

**There is no DataForSEO status-code guard anywhere on the search-volume path.**
The SERP path has one: `importSerpResult` checks for `20000` and returns
`{ok: false, reason: "not-ready"}` for anything else, writing nothing.
`importVolumeResult` has no equivalent check, so a not-ready volume task is
still counted in `tasksReadyVolume` and simply parses zero rows;
`serp-volume-enqueue` never inspects a response body either. One of the two
paths is guarded.

**A not-ready SERP result is counted as neither a success nor a failure.** On
the tasks_ready sweep it is not added to `tasksReadySerp` and not added to
`failures` — it disappears from the return value with no signal. This and the
finding above are the same shape: a third outcome the two-bucket accounting has
nowhere to put, which is invisible in monitoring because the totals stay
internally consistent.

**`serp-enqueue` stamps `lastEnqueuedAt` for a unit the provider gave no task id
for.** No `serp_task_log` row is written in that case, so the unit looks
recently enqueued with nothing tracking it, and it will not be re-enqueued until
the staleness window passes again. The reconcile sweep cannot recover it either,
because recovery works from log rows and there is none.

**`fetchReadySerpTasks`/`fetchReadyVolumeTasks` are called outside the per-task
try/catch.** Each sweep's per-task body has its own catch, so one bad `task_get`
is logged to `worker_task_events` and counted in `failures` rather than stopping
the sweep. But a failure of the list call itself throws the whole job unhandled
and no later sweep runs at all — confirmed by asserting zero `worker_task_events`
rows in that case.

All four are pinned in
`server/workers/processors/__tests__/serp-*.characterization.itest.ts`.
No owner assigned.

### From characterizing the scheduler and t2-derive (2026-07-28)

**`t2-derive`'s two comparison windows share their boundary day.** The current
window is `[30d, 0d]` and the prior window `[60d, 30d]`, and both are inclusive
at exactly 30 days ago. A `gsc_daily` row dated on that day is counted in *both*
aggregates, so genuinely new data produces a "no change" delta instead of the
change it represents.

**`deltaPerformance` subtracts a 0–100 score from a 0–1 fraction.**
`(currentAggregates.ctr || 0) - priorRow.avgPerformanceScore`. The result is not
a meaningful quantity in either unit — values like `-79.8` are typical.

**A Drizzle `mapWith` is skipped on NULL, which makes the previous bug live.**
`sql\`COALESCE(AVG(...), null)\`.mapWith(val => val ? parseInt(val) : undefined)`:
when the aggregate matches no rows — the ordinary case when there is no historical
CWV data — Drizzle returns the NULL as JS `null` **without calling the mapper at
all**. The caller's guard is `priorRow.avgPerformanceScore !== undefined`, which
`null` passes, and `ctr - null` coerces to `ctr - 0`. So `delta_performance` is
silently written with a bogus value in precisely the case the code was written to
skip. Worth reading together with the finding above: alone, that one looks
guarded into irrelevance; this is what makes it fire.

**A CWV average of exactly 0 is dropped as if it were missing.**
`val ? parseFloat(val) : undefined` treats the number `0` as falsy, so a real
measurement of zero is indistinguishable from "never measured". Same shape as the
bug above — a falsy-check standing in for a null-check, twice in one file.

**`page_snapshots.pageId`, `statusCode`, `renderingMode` and `avgCwvScore` are
always null.** None is ever derived from the matching `pages` row,
`gsc_daily_page.page_id`, or `cwv_runs`, even when all three exist and match.

**The cron scheduler has no overlap prevention of any kind.** No lock, no dedup,
croner is constructed without `protect`, and every `jobId` is `Date.now()`-derived.
Two ticks at the same instant enqueue two jobs with identical ids, for all nine
schedulers. Any deduplication would have to come from BullMQ jobId collision
downstream.

**A failed fan-out item leaves no trace in the audit trail.** In the five
schedulers that fan out over projects or properties, the per-item catch does
nothing but `console.error` — no `recordWorkerTaskEvent`. The item is counted
neither in `queued` nor in `skipped`, and writes zero rows to
`worker_task_events`, so the completed summary silently undercounts.

That last one is the fourth instance of a single pattern across four unrelated
files: an outcome the code's two-bucket accounting has nowhere to put. The others
are the not-ready SERP result counted as neither success nor failure, the "Too
many redirects" message discarded at insert time, and the SERP unit stamped
`lastEnqueuedAt` with no log row. Each stays invisible in monitoring *because*
the totals remain internally consistent.

All pinned in the corresponding `*.characterization.itest.ts`. No owner assigned.

### The two features that are silently inert (2026-07-28)

These are not refactor hazards. They are shipped features that do nothing, and
both were found by characterizing rather than by anyone noticing an absence.

**Rendering detection has never run, on any project.**
`sampleProjectUrls` in `server/workers/processors/rendering-detect.ts` builds
`db.selectDistinct({url}).from(pages).orderBy(() => Math.random()).limit(n)`.
Drizzle compiles that predicate to `ORDER BY $n` — a bound literal rather than a
selected-column expression — and Postgres rejects it every time with `42P10`,
"for SELECT DISTINCT, ORDER BY expressions must appear in select list". The
surrounding try/catch swallows the error and returns `[]`.

So `processRenderingDetection` always takes its no-URLs branch, for every
project, whatever its page count. It never fetches, never reaches Browserless,
never publishes an event, and never reaches the `db.update(projects)` at the end
— `renderingMode` and `renderingDetectedAt` are dead columns. It returns
`{success: true, detectedMode: "auto", confidence: 0}` unconditionally, so a SQL
construction bug is indistinguishable from "this project has no pages".

**The Browserless half of dynamic rendering is inert too.**
`fetchUrlWithBrowserless` in `page-status-check.ts` hardcodes `canonicalUrl`,
`metaRobots`, `title` and `robotsBlocked` to `null` in every return branch, so
the `??` in the caller always falls through to the direct crawl's values. Only
`statusCode`, `finalUrl` and `errorMessage` can ever come from Browserless.

Taken together: the feature decides *whether* a page needs dynamic rendering with
code that cannot run, and *renders* it with code that discards its own content
signals. Neither half has ever contributed anything.

### Other findings from the same pass

**`gsc-freshness-probe` retries auth failures forever.** On `AUTH_ERROR` it calls
`notifyGscAuthExpired` and rethrows the original `GscClientError` unwrapped.
`gsc-incremental` converts the identical condition to `UnrecoverableError` so
BullMQ dead-letters it. Same error, two processors, opposite handling — the probe
will retry a job that cannot succeed until someone reconnects the account by hand.

**`unassigned-keyword-derive` scans unbounded when a date argument is omitted.**
No implicit cutoff; pinned with a row over a year old still picked up. Given this
database's history of `53200 Out of memory` from queries scanning too many
hypertable chunks, that is the failure mode already seen in production, sitting
in a scheduled job. It also runs without a transaction, so when the trailing
`t2-derive` enqueue throws, the rows written earlier stay committed.

**A CWV metric of exactly 0 is stored identically to one never measured.**
`extractMetrics`/`extractLighthouseScores` use `metrics.lcp || null`. The two
extractors are copy-pasted between `cwv-on-discovery.ts` and `cwv-scheduled.ts`,
so the bug exists in both. Same shape as `t2-derive`'s `val ? parseFloat(val) : undefined`.

**`cwv-scheduled` has no staleness filter.** `orderBy(desc(lastSeenDate)).limit(5)`
— nothing checks when a page was last measured, despite a doc comment implying a
monthly cadence. A NULL `lastSeenDate` sorts first under Postgres's default
NULLS FIRST for DESC, so undated pages displace the most-stale dated ones.

**Page deduplication has no URL normalization.** `page-discovery` dedups on the
byte-identical URL string, so trailing slash, scheme, `www`, query string,
fragment, path case and percent-encoding each create a separate `pages` row —
nine variants of one page pinned as nine rows.

**A three-level sitemap-index chain writes an index URL into `pages`.** The
recursion cap is `maxDepth=3` and a chain that deep stops one level short of the
leaf. The index heuristic is `u.includes("sitemap")`, so an ordinary page URL
containing that substring also triggers a recursion attempt.

**`t2-derive` and `unassigned-keyword-derive` disagree on a missing project.**
The first throws "Project not found"; the second silently skips. Two derivation
jobs, two contracts for the same input.

All pinned in the corresponding `*.characterization.itest.ts`. No owner assigned.

## Two coverage gaps left open by the sub-project 5 rewire (2026-07-28)

Both were found and reported rather than papered over, and both are recorded
here so they do not disappear now that the programme is finished.

**A source-grep regression guard was dropped, not repointed.**
`server/utils/__tests__/serp-keywords-detail.test.ts` asserted that two literal
`inArray(...)` calls appeared inside the old `getTrackedKeywordDetail` body — a
scoping guard. Sub-project 4 replaced that inlined pair with a single call to
`gscDailyQueryRepo.queryDetailTrendRows`, so the shape the guard names no longer
exists anywhere. Mechanically repointing it at the repository would have matched
one of ~18 similarly-shaped calls in that file across unrelated functions, i.e.
produced a guard that passes without catching the regression it is named for —
the inert-guard failure this programme has hit four times.

It was left out deliberately with a comment. If the guarantee still matters,
it needs a *fresh* guard written against `services/serp/detail.ts` and
`gsc-daily-query.repo.ts` and proven to fail, not a repoint. Pre-existing gap
from sub-project 4, surfaced by the rewire.

**`dev/auto-login.post.ts` cannot be exercised from the test harness.**
`import.meta.dev` is a Nuxt build macro with no Vitest transform, so it is
`undefined` under the integration harness and the route's outer guard always
404s — verified by probe. The database-backed lookup below that guard is
structurally unreachable from a test, before and after the rewire. Its
characterization test documents this rather than asserting a path it never
reaches; correctness of the moved code rests on tsc and eslint alone.
