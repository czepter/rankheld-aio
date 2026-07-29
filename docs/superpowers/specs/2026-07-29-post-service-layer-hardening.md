# Post-Service-Layer Hardening — Findings and Plan

Written 2026-07-29, after the five-sub-project service-layer programme closed
(`d207658`) and a four-axis architecture review landed its verified fixes
(`5c62750`).

Everything below is **found, verified, and unimplemented**. Nothing here is
speculative: each item names files and lines, and each was surfaced either by
the review or by the characterization work that preceded it. Four agents hit an
account session limit mid-task, which is why some of this is specified rather
than done.

---

## Status — 2026-07-29, after implementation

Read this before working from the sections below; parts of them are now stale.

**Three items were already fixed by `5c62750` and this spec did not know it.**
Its "STILL OPEN" list was written from the review's notes rather than from the
diff, and the diff had gone further. Verified against the code, not the commit
message:

| Item                                          | Actual state                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1.1** DNS rebinding / unvalidated redirects | Already done. `fetchWithRedirectValidation` exists and _is_ the fetch at both `rendering-detect.ts` and `page-discovery.ts`, with per-hop re-validation and `redirect: "manual"`. `url-validator.test.ts` covers it, including "does not follow a redirect from a validated public URL to a private/metadata IP", with no real DNS lookup. |
| **2.1 #2–#6** unbounded reads                 | Already bounded. `listBySerpKeywordIds`, both `sitemap-event.repo` reads, `distinctPageUrlsByPropertyId` and `cwv-run.repo` all carry the 90-day convention; `coverageStartDate` was rewritten to `ORDER BY date ASC LIMIT 1` against the existing index exactly as **#5** specified.                                                      |
| **2.1 #7** `deleteInRange`                    | `startDate` is already required in both repositories. The optional parameter is `endDate`.                                                                                                                                                                                                                                                 |
| **2.2** missing `projects.user_id` index      | Already shipped as migration `0033_projects_user_id_idx`, declared in `schema.postgres.ts` too.                                                                                                                                                                                                                                            |

**2.1 #1** is half done: the per-URL N+1 is gone (`linkPageIdBatch` fans a
`CASE` out in one statement per table), but those UPDATEs still carry no date
predicate. Adding one is a correctness decision, not a reflex — a bound would
leave older rows with a null `pageId` permanently — so it is left open
deliberately.

**Implemented in this pass:** 1.2, 1.3, 2.3, 3.1, 3.2, the cwv-scheduled part
of 3.3, 4.1, 4.2, 4.3, 4.4, 4.5, 5.2, 5.3, and five of the eight modules in
5.1 (backlog 8 → 3).

**Still open:** 6.1 only (developer action on shared infrastructure outside
this repo). Everything else listed here as open at the time — 1.4, 2.1 #1, the
other eight instances of 3.3, the last three modules of 5.1, and all seven of
6.3 — has since been closed. 2.1 #1 was closed by windowing rather than the
date bound the paragraph above argues against; that argument was right about
the bound and wrong that it was the only option.

**Integration tests were not run.** The implementation container has Postgres
16 but no TimescaleDB, and the migrations cannot run without it — `ALTER TABLE
... SET (timescaledb.compress...)` needs the real extension's reloptions, which
no shim can provide. Unit tests (925, 0 skipped), `tsc --noEmit` and `eslint`
all pass. Where a change could be checked another way it was: the new
`worker_task_events` index and its query plan were verified with EXPLAIN
against a real Postgres 16, and the rate-limiter and metrics suites were run
for real against Redis. Every integration assertion touched by this work is
flagged as unverified in its commit message.

## How to use this

Work top-down. Section 1 is exploitable today. Section 2 is a live
out-of-memory risk on a database that has already hit it. Sections 3–6 are
correctness and maintainability, in descending order of consequence.

The programme's process rules still apply, and the most important one bears
repeating here because most of this work is _changing behaviour on purpose_:

> **Characterize before you move.** Where a fix changes what a query returns or
> what a response contains, that is a sanctioned re-record — update the pinned
> assertion, mark it `RE-RECORDED` in place with the reasoning, and say so.
> Where it does not, the existing test must pass unmodified.

And the one this codebase keeps re-learning:

> **A test must be observed failing.** Five guards in this programme could not
> fail, including the lint rule that was meant to enforce the whole
> architecture. For every fix below, add a test that would have caught the
> original, and watch it fail before you fix it.

---

## 1. Security — exploitable today

### 1.1 DNS rebinding and unvalidated redirects (High)

`server/workers/lib/url-validator.ts` exports `validateAndFetchUrl` (~184-235) —
the only function that pins the resolved IP and verifies the socket's actual
peer address after connecting. **Its only reference in the repository is a test
file.** It has never run in production.

Every real fetch site instead calls `validateUrl` and then a bare `fetch()`,
which re-resolves DNS independently:

- `server/workers/processors/rendering-detect.ts:96`
- `server/workers/processors/page-discovery.ts:95`

**The attack.** The URL is the attacker's own project `rootUrl` or page URL, so
they control its DNS. They answer the validation lookup with a public IP and the
fetch's independent lookup with `169.254.169.254`. Classic TOCTOU rebinding.

Compounding it: both call sites use the default `redirect: "follow"`, so a
validated public URL that 302s to a private address is followed with no
re-validation.

**Fix.** Route both through `validateAndFetchUrl`, and handle redirects with
`redirect: "manual"` plus per-hop re-validation.
`page-status-check.ts`'s `fetchUrlWithRedirectTracking` already implements the
per-hop pattern correctly — copy it rather than inventing a second one.

**Test.** A public URL that redirects to a private one must not be followed; a
private or metadata target must be rejected. No test may make a real DNS lookup.

> Note `server/utils/sitemap-detection.ts` had _no_ SSRF guard at all and was
> fixed in `5c62750`. Its default fetcher now routes through
> `validateAndFetchUrl` — which makes it currently the **only** production
> caller of that function.

### 1.2 `gsc-connect.post` writes unvalidated input (Medium)

`server/api/projects/[cuid]/gsc-connect.post.ts:14-29` → `server/services/gsc/connect.ts`.
`readBody` is blind-cast with no runtime validation before a database
insert/update of `propertyUrl`, `propertyType`, `backfillMonths`. Malformed
input either 500s on a NOT NULL violation or silently writes bad values.

**Fix.** Zod schema, 400 on failure, preserving the auth → ownership →
validation ordering. Follow `server/api/admin/users/[id].patch.ts`.

### 1.3 Inconsistent `ServiceError` → HTTP translation (Medium)

Four endpoints throw `createError({ statusCode: error.statusCode, message: error.message })`
unconditionally, leaking internal error text on 5xx:

- `server/api/projects/index.post.ts:21`
- `server/api/projects/[cuid]/gsc-connect.post.ts:41`
- `server/api/gsc/oauth-start.get.ts:29`
- `server/api/gsc/connections/[id]/sites.get.ts:29`

The majority pattern elsewhere (`annotations.get.ts:36-41`,
`tracked-keywords/index.get.ts:26-31`, `serp-trend.get.ts:30-35`) suppresses
`error.message` when `statusCode >= 500`. There is no shared helper.

**Fix.** Extract one `handleServiceError()` and use it everywhere. A convention
that lives in four hand-copied blocks is not a convention.

### 1.4 GSC token expiry is never checked proactively (Low, pre-existing)

`expiresAt` is stored but only ever discovered stale reactively, via Google
returning 401. Not introduced by the refactor. Worth a ticket rather than
urgent.

---

## 2. Database — a live out-of-memory risk

This database has repeatedly hit `53200 Out of memory` from queries touching too
many chunks. Hypertables are chunked on a date column: 30-day chunks for the GSC
tables, 7-day for sitemap events. A read with no lower bound Append-scans every
chunk that has ever existed.

Two were already fixed with a **90-day convention** (`latestProjectSnapshot`,
and the default lookback in `unassigned-keyword-derive`). Follow that precedent,
reusing `subtractDaysIso`.

### 2.1 Unbounded reads, in priority order

| #   | Location                                                                                         | Why it matters                                                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `page-discovery.ts:415-421` + `gsc-daily-page.repo.ts:97-129`, `gsc-daily-query.repo.ts:101-116` | **An N+1 firing unbounded UPDATEs.** `for (const url of urlsToProcess)` runs three unbounded `UPDATE ... WHERE propertyId = ? AND pageUrl = ?` per URL. Cost scales with URLs × every chunk, every discovery run.     |
| 2   | `serp-ranking.repo.ts:64-73` `listBySerpKeywordIds`                                              | No bound, no LIMIT — every measured day ever, per unit. **Contradicts its own file header claiming every method stays bounded.** Callers (`serp/competitors.ts:38`, `serp/list.ts:36`) need only the last day or two. |
| 3   | `sitemap-event.repo.ts:26-35`, `:49-66`                                                          | Two unbounded reads on 7-day-chunked hypertables, on the hot `GET /projects/[cuid]/sitemaps` request path.                                                                                                            |
| 4   | `gsc-daily-page.repo.ts:76-87` `distinctPageUrlsByPropertyId`                                    | Unbounded `selectDistinct`, per property, every discovery run.                                                                                                                                                        |
| 5   | `gsc-daily.repo.ts:89-102` `coverageStartDate`                                                   | `MIN(date)` with no predicate, joined through `project_gsc_properties`, which blocks the index-only MIN optimisation.                                                                                                 |
| 6   | `cwv-run.repo.ts:31-40`                                                                          | No bound, no LIMIT, `ORDER BY capturedAt DESC`. Check what `GET /cwv` actually needs.                                                                                                                                 |
| 7   | `unassigned-keyword-{daily,page-daily}.repo.ts` `deleteInRange`                                  | `startDate` optional by signature. Not currently exploitable — the sole caller always resolves a default — but fragile. Make it required.                                                                             |

**#5 deserves thought rather than a reflex.** `coverageStartDate` exists to find
the _earliest_ data; a 90-day floor would make it confidently wrong. Rewrite as
`ORDER BY date ASC LIMIT 1` against the existing
`gsc_daily_unique(project_gsc_property_id, date)` index — bounded by the index
rather than by a window.

**For each bound added:** state the window and why it is safe in a comment, and
add a test asserting a row just inside is included and one just outside is
excluded — **at both edges**. This programme's one real regression was an
extraction silently turning `lt` into `lte`.

### 2.2 Missing index on `projects.user_id` (Medium-High)

No index exists in any migration — only the FK constraint
(`0002_initial_projects_gsc.sql:88`). `project.repo.ts:29 listByUser` and
`:36 listByUserAfterId` both filter on it and full-scan as the table grows.

**Fix.** `CREATE INDEX ON projects(user_id, id)`.

**`pnpm db:generate` is broken** — its snapshots are frozen at 0006. Hand-write
the `.sql` under `server/db/migrations/postgres/`, add the journal entry, and
add the index to `schema.postgres.ts` so declaration and migration agree.

### 2.3 Smaller data items

- `worker-task-event.repo.ts:20-41 listPaged` — offset pagination ordered only
  by `createdAt desc`, no id tiebreaker, so equal timestamps can skip or
  duplicate rows across pages. Add `id desc`. Admin-only; one-line fix.
- `worker-task-event.repo.ts:49-63 listBySerpKeywordId` — filters on
  `(summary->>'serpKeywordId')::int` with no expression index. Add one, or
  promote the field to a real column.

> **Verified sound, do not re-audit:** all three previously-known cursor defects
> (projects-list, sync-events, the compound `(date, id)` annotation cursor) were
> hand-traced across page boundaries with duplicate dates — correct, no drop or
> duplicate. No new non-transactional writes were introduced.

---

## 3. Worker reliability

### 3.1 Eight processors never dead-letter (Medium)

`page-status-check.ts`, `page-discovery.ts`, `cwv-on-discovery.ts`,
`cwv-scheduled.ts`, `t2-derive.ts`, `cache-warm.ts`,
`unassigned-keyword-derive.ts`, `rendering-detect.ts` — none imports
`UnrecoverableError`. Every failure retries, including ones that can never
succeed ("this page will never exist").

`gsc-backfill.ts`, `gsc-incremental.ts` and `gsc-freshness-probe.ts` classify
correctly and are the model to follow.

**Start with `page-status-check` and `cwv-on-discovery`** — the two with real
user-facing consequences.

### 3.2 CWV failures leave no audit trail (High)

`cwv-on-discovery.ts`: a failed run writes no row, no event, no counter — just a
rejected promise. Silent data loss, invisible to any dashboard. Documented as a
gap in its own characterization header.

**Fix.** Write a failure row or event before rethrowing.

### 3.3 The pattern behind 3.2 — worth deciding once (Medium)

Nine instances across nine unrelated files share one shape: **an outcome the
code's two-bucket accounting has nowhere to put.** The code models "worked" and
"threw"; anything else vanishes, and it is invisible in monitoring _because_ the
totals stay internally consistent.

- a not-ready SERP result counted as neither success nor failure
- `importVolumeResult` has no status guard at all
- a "Too many redirects" message discarded at insert
- `serp-enqueue` stamps `lastEnqueuedAt` with no log row when `providerTaskId` is null
- a failed cron fan-out item writes no `worker_task_event`
- a URL rejected for domain mismatch dropped with only a `console.warn`
- a CWV run where every page fails still returns `status: "success"`
- a failed CWV run leaves no trace at all (3.2)
- a rendering-detect SQL failure indistinguishable from "no pages"

At nine-in-nine this is a design property of the worker layer, not nine
coincidences. **Decide it once** — a shared "skipped/degraded" outcome recorded
alongside success and failure — rather than nine separate judgement calls about
what to count.

Each is pinned by a characterization test, so fixing any is a sanctioned
re-record.

---

## 4. Tests and enforcement

### 4.1 Four tautological source-grep tests (High)

The sixth, seventh, eighth and ninth instances of a shape already found three
times. Each asserts a string that is present for a reason other than the one the
test names.

| Location                                    | Why it cannot fail                                                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tracked-keyword-patch.test.ts:45-47`       | `toContain("fetchFrequency")` matches the `readBody<{...}>` type annotation, not the forwarding call. Delete the forwarding line and it still passes.                     |
| `tracked-keyword-groups-crud.test.ts:65-68` | `toContain("groupId")` — same file, same shape, matches the type declaration.                                                                                             |
| `tracked-keyword-groups-crud.test.ts:29-35` | `toContain("normalizeKeywordGroupRules")` file-wide against `group-writes.ts` proves only that the import exists (line 3), not that `createTrackedKeywordGroup` calls it. |
| `pages-options.test.ts:48-52`               | Four unscoped file-wide checks; `orderBy` appears at 6 unrelated sites and `pages.cuid` also in a stale doc comment.                                                      |

**Fix.** Use the `extractFnBody` helper already used correctly in
`competitors-endpoints.test.ts` and `serp-enqueue.test.ts` to scope each
assertion to the function that owns the guarantee — **and prove it discriminates**
by perturbing the target and watching it fail.

### 4.2 A guard that was dropped and needs rewriting (Medium)

`server/utils/__tests__/serp-keywords-detail.test.ts` asserted two literal
`inArray(...)` calls inside the old `getTrackedKeywordDetail` body — a scoping
guard. The extraction replaced that inlined pair with a single
`gscDailyQueryRepo.queryDetailTrendRows` call, so the shape it named no longer
exists. It was **deliberately dropped rather than repointed**, because
mechanically repointing it would have matched one of ~18 similar calls and
passed regardless of the regression it was named for.

**If the guarantee still matters, it needs a fresh guard** against
`services/serp/detail.ts` and `gsc-daily-query.repo.ts`, proven to fail. Not a
repoint.

### 4.3 Five `it.skip` stubs asserting nothing (Medium)

`gsc-incremental.test.ts:5-13`, `page-status-check.test.ts:371-379`,
`cwv-on-discovery.test.ts:169-187`, `page-discovery.test.ts:15-23`,
`rendering-detect.test.ts:16-24` — each body is `expect(true).toBe(true)`,
covering SSRF protection, Browserless timeout/retry, redirect-chain tracking and
sitemap discovery. They read as "tested" in any coverage tool.

**Implement or delete.** SSRF and retry-backoff are not cosmetic — and 1.1 above
is precisely the SSRF hole one of these stubs claims to cover.

### 4.4 Services-layer db-ban still at `warn` (Medium)

`eslint.config.mjs`: the adapter db-ban is `error`; the sibling services-layer
ban is `warn`, with no comment explaining why it was not escalated alongside it.
Given the adapter rule's deliberate, documented `warn` → `error` progression,
this reads as an oversight.

**Fix.** Flip to `error` if the count is zero, or record the remaining count and
an owner, matching the pattern used for the adapter rule.

### 4.5 Smaller test-health items (Low)

- `server/utils/metrics.ts` + `server/test/harness.ts:20` — Redis-backed metric
  counters are never flushed by `truncateAll()`. Genuine cross-file shared state,
  currently non-flaky only because the one assertion reading it is guarded by
  `if (total > 0)`.
- `rate-limiter.itest.ts:75` — a real 1.5s `setTimeout` asserting exact
  token-bucket refill. Inject a fake clock; the Lua script already accepts an
  explicit `now`.
- `services/pages/discovery.ts:35-41` and `services/rendering/detect.ts:33-39` —
  `catch { console.error(...); return []; }` makes a transient database error
  indistinguishable from a genuine empty result. This is exactly how the
  rendering-detect outage stayed invisible.
- `tsconfig.json` is only `{"extends": "./.nuxt/tsconfig.json"}`. `postinstall`
  regenerates `.nuxt`, so CI is currently safe — but a workflow that skips
  install or caches `.nuxt` across branches would silently inherit stale types,
  which is how 7 real errors hid for weeks. Worth a comment recording the
  dependency.

---

## 5. Architecture consistency

### 5.1 Eight `server/utils` modules still hold raw Drizzle (Medium)

Tracked at `warn` since `32cae72`, visible and countable:

```
admin-stats.ts            dataforseo-admin.ts
auth.ts                   dataforseo-locations-sync.ts
events.ts                 user-properties.ts
worker-task-audit.ts      worker-task-schedules.ts
```

Split each into a repository plus a service, delete the original rather than
leaving a re-export shim, and repoint callers. When the count reaches zero,
merge this block into the adapter block at `error` and delete it.

`events.ts` and `auth.ts` are infrastructure with many callers — do those last
and carefully.

### 5.2 Inconsistent `findById` return convention (Medium)

Same operation, same name, two different not-found sentinels:

- `| undefined` — `serp-keyword.repo.ts:64`, `user.repo.ts:26`
- `| null` — `gsc-connection.repo.ts:27`, `page.repo.ts:124`

`| null` is already the majority idiom. Normalize the two outliers so the next
repository author does not have to read each file to know which to expect.

### 5.3 `findProjectFor<X>` wrapper inconsistency (Low)

`services/cwv/scheduled.ts:18-22` and `services/cache/warm-payload.ts:46-51`
each define a one-line pass-through of `findProjectByIdAsSystem` with a
different name and no added logic, while `services/rendering/detect.ts:18` and
`services/performance/t2-derive.ts:373` call it directly.

Pick one shape. Not urgent; it is the kind of inconsistency that compounds when
the next processor is added.

---

## 6. Environment and carried-forward

### 6.1 `max_files_per_process` — developer action

The shared Postgres runs with `max_files_per_process` unset (PG default 1000).
Roughly 13–16 concurrent backends exhaust what the host grants, producing
`FATAL 53000` and crashing the instance into WAL recovery.

Add `-c max_files_per_process=200` to the postgres service command in
`/Users/christian/www/databases/docker-compose.yml` and restart it. **Shared
infrastructure outside this repo, and it needs a container restart** — the
developer's call, not an agent's.

Until then: **integration runs must stay in batches of 8.** Sixteen crashes it.
`pnpm test:integration:batched` handles this.

### 6.2 `dev/auto-login.post.ts` is untestable from the harness

`import.meta.dev` is a Nuxt build macro with no Vitest transform, so it is
`undefined` under the integration harness and the route always 404s. Its
database path is structurally unreachable from a test; correctness rests on
`tsc` and eslint alone. Documented in its characterization test rather than
papered over.

### 6.3 Frozen product findings — all seven now closed

Each was pinned in a characterization snapshot, so none could drift silently.
Fixing any was a separate decision requiring a sanctioned re-record; all seven
have now been taken, in two passes (1/3/5, then 2/4/6/7). See the addenda in
`2026-07-29-hardening-remainder.md` for what each turned out to be — three of
the four in the second pass were not the product decisions they were filed as,
and two were mis-stated here:

- **Finding 3 is not a missing predicate.** `gsc_daily_query_page` has no
  `country` column and the query x page x country cube is never synced. The
  screens declare their scope instead.
- **Finding 7 is data loss, not an awkward record.** The row below says "leaves
  a group with no rules", which describes the create path. The update path is
  UPDATE name, DELETE every rule, INSERT the new set — a failure between the
  last two strips an EXISTING, working group of every rule. That is why it was
  fixed before findings 2, 4 and 6 rather than after them.

| #   | Finding                                                                                               | Impact                                                 |
| --- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 1   | `clicks`/`impressions` return as strings from `SUM()` while the empty case yields numeric `0`         | Frontend arithmetic concatenates instead of adding     |
| 2   | `overview.get.ts` and `pages.get.ts` silently drop GSC rows whose URL has no matching `pages` row     | Dashboard under-reports traffic with no signal         |
| 3   | `queries/[query].get.ts` and `pages/[slug].get.ts` apply no country predicate to the attribution join | **Two halves of one screen describing different data** |
| 4   | The unassigned-keyword branch returns `trend[].clicks` as a string                                    | Type inconsistency within one response                 |
| 5   | The 409-on-duplicate catch is dead code on four endpoints                                             | A duplicate name returns an uncaught 500               |
| 6   | `page-groups/[groupId].get` returns `200 { group: null }`; `groups/[groupId].get` throws 404          | Sibling endpoints, two contracts                       |
| 7   | Group and page-group writes are non-transactional loose sequences                                     | A mid-sequence failure leaves a group with no rules    |

~~**Finding 3 remains the one worth fixing first**~~ — that ranking held while
finding 7 was read as "a group with no rules". Re-read against the code, 7 is
the one that destroys existing data, and it went first.

---

## Suggested sequence

1. **1.1** — the only item with a concrete attack path against a live
   deployment.
2. **2.1 #1–#4** and **2.2** — the out-of-memory risk, on a database that has
   already gone down this way.
3. **4.1** — four tests that cannot fail, in a codebase whose defining lesson is
   that a check which cannot fail gets believed.
4. **3.1 / 3.2** — infinite retries and silent data loss.
5. **1.2 / 1.3** — input validation and the shared error-translation helper.
6. **5.1** — the eight remaining `server/utils` modules, ending with the block
   merged into `error`.
7. **3.3** — decide the third-outcome pattern once, then apply it.
8. Everything else, as capacity allows.

## A note on how this list was produced

Four parallel read-only reviews — architecture, security, data/performance,
tests and config — each briefed with this codebase's specific history rather
than a generic checklist. That framing is why they found what they did: the
security review knew about the branded `asSystem` bypass and the internal-id
trust boundary; the data review knew about the `53200` incidents and the three
cursor defects; the test review knew the four inert guards and was required to
_prove_ any tautological assertion by quoting the line that makes it always
true.

The single most valuable finding was not a bug: **lint ran nowhere in CI**, so
the layering rule the entire programme existed to produce was enforced by
nothing. Fixed in `5c62750`. It is worth asking, of anything on this list, not
only "is it correct" but "does it run".
