# Hardening Remainder — Implementation Plan

Written 2026-07-29, after the first implementation pass on
`2026-07-29-post-service-layer-hardening.md` closed 1.2, 1.3, 2.3, 3.1, 3.2,
4.x, 5.2, 5.3 and five of 5.1's eight modules.

This plan covers what that pass left open. Every item below was re-read
against the code before being planned, and **two of them are materially
different from how the parent spec describes them** — that is the main reason
this document exists rather than a checklist.

The parent spec's process rules still apply, unchanged:

> **Characterize before you move.** A behaviour change is a sanctioned
> re-record — update the pinned assertion, mark it `RE-RECORDED` in place with
> the reasoning, and say so.

> **A test must be observed failing.** For every fix, add a test that would
> have caught the original, and watch it fail before you fix it.

---

## Status — implemented

All four phases landed. Two things the plan did not anticipate:

**The layering rule caught something the moment it was widened.** Extending the
adapter block over `server/utils/**` made `events.ts`,
`worker-task-schedules.ts` and `auth.ts` fail on a _different_ clause — the one
banning adapters from importing repositories directly. It was right: the first
two were services in everything but directory (moved to
`services/events/project-events.ts` and
`services/scheduling/worker-task-schedules.ts`), and auth.ts's two Better Auth
database hooks are business rules, not session parsing (moved to
`services/auth/bootstrap.ts`). No exemption was added for any of it. Needing
one would have been the signal that the rule was fighting the architecture
rather than describing it.

`worker-task-schedules.ts` also turned out to have a second database path the
plan missed: a `TriggerDependencies.db` that reimplemented part of Drizzle's
query API in a type so a test could stub it, standing in for two reads
`services/scheduling/fanout.ts` already owns.

**Phase D's premise was wrong.** Spec 1.4 reads as though checking `expiresAt`
proactively is the fix. `expiresAt` is the ACCESS token's expiry — an hour out
at all times, refreshed automatically — so surfacing it would show every user
a permanently-expiring credential. The state that actually needs a user is the
refresh token being revoked, which was detected and emailed about but never
persisted. Migration 0035 adds `gsc_connections.reauth_required_at`; the
settings page can now say what is wrong instead of the email being the entire
interface.

Writing Phase B's enqueue test also showed how that defect survived: the
cadence suite's provider mock resolved to `[]` — no task ids at all — and still
asserted `enqueued: 1`, because `enqueued` counted the batch regardless of what
came back.

Final state: `eslint` 0 errors 0 warnings (the `server/utils` block no longer
exists), `tsc --noEmit` 0 errors, 941 unit tests / 0 failed / 0 skipped.

**Integration tests were not run** — this container has Postgres 16 but no
TimescaleDB, so the migrations cannot apply. Where a claim could be checked
another way it was: the drizzle unique-violation error shape was read off a
real Postgres 16 rather than inferred, and every new guard was watched failing
against the code it replaces.

---

## Two corrections to the parent spec

### 5.1's remainder is small, not the heavy part

The parent spec warns that `events.ts` is "infrastructure with many callers —
do those last and carefully". It has 30 caller files and exactly **one**
database call: `recordProjectSyncEvent`'s `db.insert(syncEvents)`. Everything
else in its 328 lines is pure event-constructor functions, and
`sync-event.repo.ts` already exists and already owns that table.

`worker-task-schedules.ts` is the same shape: 654 lines, one `select` from
`worker_task_events` (`:393-415`). The rest is cron definitions and scheduling
arithmetic.

Neither is a risky refactor. `dataforseo-admin.ts` is the only one of the
three with real query surface.

### 6.3 finding 3 cannot be fixed by adding a country predicate

The parent spec says `queries/[query].get.ts` and `pages/[slug].get.ts`
"apply no country predicate to the attribution join", which reads like a
one-line fix. They apply none because **the column does not exist**:
`gsc_daily_query_page` has no `country` (`schema.postgres.ts:663`), and there
is no country-scoped variant of it. `gsc_daily_query_country` is
query×country with no page; `gsc_daily_page_country` is page×country with no
query. The query×page×country cube is never synced from GSC at all.

So the choice is not "add a predicate". It is:

1. **Make the screen honest.** Label the attribution panel as covering all
   countries whenever a country filter is active. Hours, no migration, and it
   removes the actual user harm — two contradictory numbers presented as one
   view.
2. **Sync the missing dimension.** A new GSC backfill level for
   query+page+country, a new hypertable, a historical backfill, then the
   predicate. Days, plus ongoing GSC API quota and storage.

**This plan does (1).** (2) is a product decision with a real cost, and taking
it by accident — because a spec line implied a predicate was missing — is
exactly the failure mode this programme keeps writing down.

---

## Phase A — finish 5.1, then flip the rule to `error`

The point of the whole layering programme. At zero violations the
`server/utils` block merges into the adapter block at `error`, and the rule is
finally enforced by something that fails a build instead of by whoever reads
the lint log.

| Module                     | Query surface | Destination                                                                                                                                  |
| -------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `events.ts`                | 1 insert      | `sync-event.repo.ts#insertEvent`. `publishProjectEvent` and every `create*Event` signature is unchanged, so **none of the 30 callers move**. |
| `worker-task-schedules.ts` | 1 select      | `worker-task-event.repo.ts`.                                                                                                                 |
| `dataforseo-admin.ts`      | 3 functions   | `worker-task-event.repo.ts` + `serp-keyword.repo.ts`, service at `services/admin/dataforseo.ts`.                                             |

**Bonus defect, found while planning.** `listDataForSeoKeywords`
(`dataforseo-admin.ts:127`) reads
`select({summary}).from(workerTaskEvents).where(eq(taskName,'serp-fetch'))`
with **no date bound** — an unbounded read on a table that grows with every
job the worker layer runs, on an admin page. This is the section-2 shape the
parent spec is about and it was not in its list. Bound it while moving it, and
apply the same 90-day convention `getDataForSeoSpendSummary` already uses.

That bound changes what the admin page shows: `costToDate` becomes
`cost (90d)`. That is a visible change and needs saying, in the UI as well as
the commit.

**Then:** delete the `server/utils` block from `eslint.config.mjs` and extend
the adapter block's `files` to cover `server/utils/**`, keeping the `mcp`
subtree it already covers. Verify with a probe file that the rule errors.

---

## Phase B — the six remaining 3.3 instances

Three landed in the first pass (both CWV ones, and the rendering-detect
swallow). `job-failures.ts` and the `skipped`/`degraded`/`failed` vocabulary
now exist, so these are applications of a decision already made, not six fresh
judgement calls.

Ordered by consequence:

1. **`serp/enqueue.ts:103-108` — the one that costs money.** `enqueued +=
batch.length` counts the whole batch, and `updateLastEnqueuedAtByIds`
   stamps _every_ enqueueable row — including units for which the provider
   returned no `providerTaskId`. Those have no `serp_task_log` row, so
   reconcile can never find them, but `lastEnqueuedAt` says they were
   enqueued, which suppresses re-enqueue until the next cadence window. The
   keyword silently stops being measured. **Fix:** count and stamp only rows
   that produced a task id; return `droppedNoTaskId`.
2. **`cron-scheduler.ts` — five fan-out loops.** The per-item `catch` writes
   only a `console.error`; the run then reports `status: "success"` with
   `queued`/`skipped` counts that a failed item appears in neither of. **Fix:**
   a `failed` counter, a `worker_task_event` per failed item, `failed` in the
   summary, and `degraded` when any item failed.
3. **`page-status-check.ts:738`** — `errorMessage: statusCode === null ?
errorMessage : null` discards "Too many redirects" whenever the chain
   yielded any status code at all. **Fix:** persist the message independently
   of the status code.
4. **`page-discovery.ts:301,355`** — URLs rejected for domain mismatch are a
   `console.warn` only. **Fix:** count them, return `urlsRejected`, where
   `worker_task_events.summary` picks it up.
5. **`serp/import.ts:235`** — `not-ready` is counted as neither ok nor error
   in the recover loop. **Fix:** a third bucket in the return shape.
6. **`serp/import.ts:164` — `importVolumeResult` has no status guard.** It
   parses whatever arrives, including an errored DataForSEO payload.
   **Fix:** the same `status_code !== 20000` check `importSerpResult` has.

---

## Phase C — 6.3 findings 1, 5 and 3

Each is pinned by a characterization snapshot, so each is a sanctioned
re-record.

- **Finding 1** — `SUM()` returns `clicks`/`impressions` as strings while the
  empty case yields numeric `0`, so frontend arithmetic concatenates instead
  of adding. `.mapWith(Number)` on the aggregates. Cheapest real fix on the
  list.
- **Finding 5** — the 409-on-duplicate catch is dead on four endpoints.
  `serp/group-writes.ts:38` tests only `code === "23505"`, while
  `groups/keyword-group-writes.ts:45` _also_ matches the message. Someone
  already found the code check insufficient and fixed one of five files.
  **Fix:** extract the working predicate once and use it everywhere.
- **Finding 3** — option 1 above. The attribution panel declares its own
  scope when a country filter is active, instead of presenting all-country
  data as country-filtered.

---

## Phase D — 1.4, GSC token expiry

`expiresAt` is written (`gsc/oauth-callback.ts:63`) and read nowhere. Expiry
is discovered reactively, when Google answers 401 and a backfill
dead-letters.

Proactive _refresh_ duplicates logic `isGscReauthorizationRequiredError`
already handles. Proactive _visibility_ does not exist at all, and is the
cheaper half of the value: surface `expiresAt` through `sync-overview` so the
syncs settings page can say "reconnect needed" before a sync fails.

---

## Addendum — 2.1 #1 is closed, by windowing rather than bounding

Written after the discussion that followed this plan. The plan listed 2.1 #1
under "deliberately not doing", on the grounds that a date bound would leave
older rows permanently unlinked. That reasoning was right about the bound and
wrong about the conclusion: the bound was never the only option.

**Windowing gets the win without the loss.** The `53200` failure is peak
concurrent chunks in ONE statement, not total work. So walking the property's
whole history in 90-day windows touches the same rows, at a fraction of the
peak. Measured against a real Postgres 16 with 7-day partitions and 17 months
of rows: **105 partitions in one statement, down to 14**, with all 516 rows
still linked and a re-run writing nothing.

The bound would have been actively harmful, and the reason is worth keeping:
`upsertDailyPageRows` never sets `page_id`, so a GSC backfill lands up to 16
months of rows with it null, and the discovery backfill is the only code path
that ever fills them in. A 90-day floor would have left everything older
invisible to the nine reads that filter on `page_id` — widening 6.3 #2's
silent under-reporting instead of closing anything.

Two things checked rather than assumed, because both could have gone the
other way:

- **`page_id IS NULL` is safe to add.** A row's correct `page_id` never
  changes — `pages_unique` is `(project_id, url)`, `pages` rows are never
  deleted anywhere in the repository layer, and ids are stable. There is no
  "needs re-linking" case for it to skip.
- **The "anon" (`Nicht zugeordnet`) bucket is untouched.** Its derivation is
  URL-keyed throughout — `pageDailyKey` is
  `(property, date, page_url)` — and never reads `page_id`. Same for pages
  that 404: they stay linked, because nothing un-links.

**Not done: the watermark.** A `page_link_linked_through` column would make
the steady-state run O(1 window) instead of O(history). `page_id IS NULL`
already collapses the write cost, so this is state that has to be kept
correct in exchange for scan cost that has not been shown to matter. Add it
if a profile says so.

---

## Addendum — 6.3 findings 2, 4, 6 and 7 are closed

Written after the discussion that followed the 2.1 addendum. All four were
listed below as "a separate product decision". Three of them turned out not to
be one, and the fourth was not the finding it was filed as.

**#7 was mis-ranked as a tidiness item.** Three files carried the same comment
— _"Both writes stay NOT transactional… Do not wrap either in a transaction."_
— justified by the create path, where a failure between the two writes leaves a
brand-new group with no rules. The user can see that group and delete it. But
the same comment covered the update path, which is UPDATE name, DELETE every
rule, INSERT the new set. A failure between the DELETE and the INSERT does not
produce a half-created group; it strips an **existing, working** group of every
rule, so it silently matches nothing. That is data loss on a routine edit, and
it is why this went first rather than last.

The transaction opens in the repository, because services may not import
`#server/db` — `annotation.repo.ts` already had the precedent. The granular
`insertGroup` / `updateGroupName` / `deleteRulesByGroupId` /
`insertRulesIgnoringDuplicates` exports are gone: leaving them public leaves
the loose sequence one import away from being reassembled.

**#4 was finding 1 in a file finding 1 missed.** Same driver behaviour —
`SUM()` over an `integer` returns `bigint`, postgres-js maps a bigint to a
string — and the committed snapshot froze `trend: [{clicks: "8"}]` in a field
the response type declares as `number`. Three of the four functions had callers
coercing with `toNumber(...)`, which reads as defensive and was actually
load-bearing. Tightening the row types let three `as unknown as` casts go, so
declaring the truth (`clicks: string`) is now a **compile error** rather than a
silent runtime value.

**#6 was narrower than it looked, and the check that mattered was the
frontend.** `page-groups/[groupId].get` answered 200 with a zero body and
`group: null`; the sibling throws 404. What the finding did not say is that PUT
and DELETE on the _same_ resource already 404 — so one resource answered
"missing" three ways depending on the verb. Converging cost nothing on screen:
both detail pages fetch through `useAsyncData(..., { default: emptyDetail })`,
whose default already carries `group: null`, so a rejected fetch renders what
the 200 rendered. That was checked before the change, not asserted after it.

**#2 is the one that genuinely was a product decision, and it was taken
narrowly.** The rows stay dropped from `pages` — there is no page to attribute
them to, and inventing one would put traffic on a URL the project may not own.
What was added is the admission: `summary.unattributed` and
`unattributedPageClicks`, shaped and styled exactly like the
`anonymizedQueryClicks` line that already exists for queries GSC withholds.

The real risk there was not counting but **drift**: a counter that judged
attribution slightly differently from the aggregator would report a confidently
wrong number. So both now call one `matchProjectPageIdentity`, and the guard
that holds it is a conservation assertion — aggregated clicks plus
unattributed clicks equals the input. The obvious wrong counter
(`byUrl.has(row.pageUrl)`, ignoring page-id matches and canonical-URL
equivalence) fails 3 of 6 cases, that one included.

**Integration tests were not run** for any of the four — this container has
Postgres 16 but no TimescaleDB. Every snapshot re-record below is reasoned from
the fixture rather than observed, and said so in its commit.

---

## Deliberately not doing

- ~~**2.1 #1, the date bound.**~~ Closed after discussion — see the
  addendum above. Windowed rather than bounded.
- ~~**6.3 findings 2, 4, 6, 7.**~~ Closed — see the addendum above.

- **6.1, `max_files_per_process`.** Shared infrastructure outside this repo,
  and it needs a container restart. Developer action.

### Left open on purpose

- **Neither group detail page tells the user a group is gone.** Both render an
  empty group for a 404 — that was true of the keyword page before #6 and is
  now true of both, consistently. Making them say "not found" is a frontend
  change with its own design question (empty state vs. error page vs.
  redirect), not part of converging the contract.
- **`aggregateProjectPages`'s drop is still a drop everywhere else.** #2 wired
  the count into the two screens where a user tallies page clicks. The same
  aggregator also runs in query detail, page-group metrics and historical
  pages; those responses have no `unattributed` field. Adding it there is
  cheap now that the helper exists, but it needs a place in each response
  shape and each screen, and no evidence yet says those screens mislead.
