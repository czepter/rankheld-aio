# GSC Freshness Polling Design

## Goal

Poll Google Search Console every 3 hours to detect newly available fresh data,
store incomplete rows for early visibility, show that incompleteness in the
product, and overwrite the same rows once Google reports finalized data.

The feature should reduce dashboard latency without blindly running expensive
full incremental syncs when Google has no new data. It must also avoid turning
every 3-hour freshness check into a quota-heavy full sync.

## Context

The project already has the required job infrastructure:

- BullMQ queues for `gsc-incremental` and related post-sync work.
- Croner schedules in the worker process.
- Worker-task audit events and admin-visible schedules.
- T1 GSC hypertables with natural unique keys and upsert semantics.
- A `GscClient` wrapper and a Redis-backed rate limiter.

Google's Search Analytics API supports this workflow directly:

- `dataState: "all"` includes fresh data.
- `dataState: "final"` includes only finalized data.
- `metadata.first_incomplete_date` is returned for date-grouped `all`
  requests when the response contains incomplete data.
- Google recommends querying recent date ranges grouped by date to learn what
  data is available.

References:

- https://developers.google.com/webmaster-tools/v1/searchanalytics/query
- https://developers.google.com/webmaster-tools/v1/how-tos/all-your-data
- https://developers.google.com/webmaster-tools/limits

## Approach

Add a lightweight freshness poll before expensive sync work, then gate expensive
syncs with dedupe, cooldown, jitter, and level staging.

Every 3 hours, a new `gsc-freshness-poll` cron queues one poll job per connected
`project_gsc_properties` row. Poll jobs are not queued all at once; the cron
applies per-job delay jitter so properties are spread across the 3-hour window.
The poll job performs one cheap Search Analytics query per property:

- level: `daily`
- dimensions: `["date"]`
- `dataState: "all"`
- range: last 10 days
- small row limit

The poll job compares Google's latest returned date and
`metadata.first_incomplete_date` against stored property-level freshness state.
It queues `gsc-incremental` only when there is new incomplete data, a newer
Google date, or a previously incomplete window that now needs finalization.
Before queueing heavy sync work, it must acquire a short-lived dedupe key for
`(property, dataState, startDate, endDate, levelStage)` so repeated polls do not
resync the same incomplete window every 3 hours without a reason.

The existing daily GSC sync stays in place as a robustness backstop. The new
3-hour poll handles freshness; the daily sync continues to catch missed final
updates.

Fresh syncs are staged by data cost:

1. Immediate lightweight stage: `daily`, `daily_country`, `daily_query`,
   `daily_page`.
2. Deferred heavy stage: `daily_query_page`, `daily_query_country`,
   `daily_page_country`.

The heavy stage is queued only when the lightweight stage succeeds and the
current per-user/property budget allows additional load. If budget is not
available, the poll records a skipped heavy stage and relies on the next poll or
the daily sync.

## Data Model

Extend all seven GSC T1 hypertables with row freshness metadata:

- `data_state text not null default 'final'`
- `is_incomplete boolean not null default false`
- `first_incomplete_date date null`
- `finalized_detected_at timestamp null`

Allowed `data_state` values:

- `final`: the row is finalized according to Google's freshness metadata.
- `incomplete`: the row is inside Google's incomplete window and may change.

The existing unique constraints stay unchanged. This keeps incomplete and final
rows on the same natural keys, so final syncs overwrite incomplete values using
the existing upsert model.

The migration should be safe for existing Timescale hypertables:

- Add columns as nullable/defaultable metadata changes first.
- Backfill existing rows in bounded batches only if the database requires it.
- Enforce `not null` after existing rows are valid.
- Check compressed chunks before choosing a single large table rewrite.

Extend `project_gsc_properties` with property-level freshness state:

- `last_freshness_poll_at timestamp null`
- `last_fresh_data_at date null`
- `first_incomplete_date date null`
- `freshness_status text not null default 'idle'`
- `last_incomplete_sync_start date null`
- `last_incomplete_sync_end date null`
- `last_finalization_sync_start date null`
- `last_finalization_sync_end date null`

Allowed `freshness_status` values:

- `idle`: no fresh or incomplete window is currently known.
- `incomplete`: Google currently reports incomplete data for this property.
- `final`: the latest known fresh window has been finalized.

This property-level state lets APIs and UI show freshness without scanning large
hypertables. The window columns also prevent finalization from being guessed
from a single status flag after partial failures.

## GSC Client

Extend `GscClient.query` so callers can request a `dataState`:

- Default remains `final` to preserve current behavior.
- Freshness probe and incomplete sync pass `all`.
- Finalization sync passes `final`.

The client should expose response metadata for probe calls. The existing row
return type is not enough because the poll decision depends on
`metadata.first_incomplete_date`.

A small probe-specific method is preferable to changing every existing caller:

```ts
async queryDailyFreshness(args: {
  propertyUrl: string;
  startDate: string;
  endDate: string;
}): Promise<{
  rows: GscQueryRow[];
  firstIncompleteDate: string | null;
}>;
```

## Worker Flow

Add a new queue and processor:

- queue: `gsc-freshness-poll`
- processor: `processGscFreshnessPoll`
- concurrency: low, for example `2`
- per-property Redis lock TTL: 15 minutes

Poll job behavior:

1. Load the property and its GSC connection.
2. Acquire a per-property lock.
3. Query daily freshness for the last 10 days with `dataState: "all"`.
4. Derive `latestGoogleDate` from returned date rows.
5. Read `firstIncompleteDate` from response metadata.
6. If no returned date exists, record a skipped result and update
   `last_freshness_poll_at`.
7. If `firstIncompleteDate` exists, update the property as `incomplete`, store
   the incomplete window, and queue the lightweight `gsc-incremental` stage for
   `firstIncompleteDate..latestGoogleDate` with `dataState: "all"` if the
   dedupe key is available.
8. If no `firstIncompleteDate` exists but the property previously had an
   incomplete window, queue `gsc-incremental` for
   `last_incomplete_sync_start..last_incomplete_sync_end` with
   `dataState: "final"` if that finalization window has not already been
   queued. Mark the property as `final` only after the finalization sync
   succeeds.
9. If the latest Google date advanced without incomplete metadata, queue
   `gsc-incremental` for the newly available final window
   `last_fresh_data_at + 1 day..latestGoogleDate`, again behind a dedupe key.
10. Queue the heavy level stage only after the lightweight stage succeeds and
    budget checks pass. This applies to both incomplete and finalization syncs;
    if the heavy finalization stage is skipped, the existing daily full sync is
    the guaranteed fallback.
11. Record worker-task audit events for scheduled, queued, skipped, completed,
    and failed outcomes.

If quota or rate-limit checks fail, the poll should not queue heavy sync work.
It should let BullMQ backoff retry and rely on the next 3-hour poll.

Redis keys:

- Poll lock: `gsc:freshness-poll:lock:{projectGscPropertyId}` with 15 minute
  TTL.
- Sync dedupe:
  `gsc:fresh-sync:{projectGscPropertyId}:{dataState}:{startDate}:{endDate}:{stage}`
  with 2.5-3 hour TTL.
- Budget gate:
  `gsc:fresh-budget:{googleAccountEmail}` using the existing rate limiter or a
  stricter soft cap for freshness-triggered heavy stages.

## Incremental Sync Changes

Extend `gsc-incremental` job payload with optional fields:

```ts
type GscIncrementalJobData = {
  projectGscPropertyId: number;
  projectId: number;
  triggeredBy?: string;
  startDate?: string;
  endDate?: string;
  dataState?: "final" | "all";
  firstIncompleteDate?: string | null;
  levelStage?: "light" | "heavy" | "all";
};
```

Default behavior remains the current 5-day final sync when optional fields are
omitted.

Level selection:

- `light`: `daily`, `daily_country`, `daily_query`, `daily_page`
- `heavy`: `daily_query_page`, `daily_query_country`, `daily_page_country`
- `all`: current full seven-level behavior

When `dataState` is `all`, the worker classifies rows by
`firstIncompleteDate`:

Rows before `firstIncompleteDate`:

- `data_state = 'final'`
- `is_incomplete = false`
- `first_incomplete_date = null`
- `finalized_detected_at = null`

Rows on or after `firstIncompleteDate`:

- `data_state = 'incomplete'`
- `is_incomplete = true`
- `first_incomplete_date = firstIncompleteDate`
- `finalized_detected_at = null`

When `dataState` is `final`, the worker writes rows with:

- `data_state = 'final'`
- `is_incomplete = false`
- `first_incomplete_date = null`
- `finalized_detected_at = now()`

`finalized_detected_at` is the time Rankheld observed the row as final. It is
not Google's internal finalization timestamp.

The upsert code should be extracted behind a tested helper before freshness
metadata is added to all seven levels. Without that helper, seven duplicated
switch branches will be too easy to update inconsistently.

Post-sync follow-up jobs, including unassigned keyword derivation and T2
derivation, continue to run after successful incremental syncs. They must be
deterministic for the affected date window: incomplete syncs may produce
temporary derived values, and final syncs must recalculate and overwrite the
same affected derived window so provisional values do not persist.

## API and UI

Expose freshness through existing project sync/performance responses:

```ts
{
  status: "idle" | "incomplete" | "final";
  lastFreshnessPollAt: string | null;
  latestGoogleDate: string | null;
  firstIncompleteDate: string | null;
}
```

For project-level and filterable performance endpoints, freshness is aggregated
over the relevant connected properties:

- `status = "incomplete"` if any included property is incomplete.
- `firstIncompleteDate` is the earliest incomplete date across included
  properties.
- `latestGoogleDate` is the latest known Google date across included
  properties.
- `lastFreshnessPollAt` is the latest poll timestamp across included
  properties.

This avoids showing a single property's freshness state as if it represented the
entire project.

UI behavior:

- Project sync/status surfaces show the new `gsc-freshness-poll` schedule and
  last run status.
- Performance pages show a compact notice when the active data includes an
  incomplete window, for example: `Daten ab 12.06. sind vorläufig`.
- Charts and tables do not need per-row badges in this iteration. The
  property-level freshness notice is sufficient and avoids noisy tables.

## Error Handling

- Authentication and property access errors keep the existing GSC client error
  classification.
- Rate-limit and quota errors skip heavy sync queueing and rely on retry/backoff.
- Repeated incomplete windows are deduped and do not queue another sync until
  the dedupe TTL expires or Google reports a newer latest date/window.
- Poll lock collisions return a skipped result.
- Missing GSC connections are counted as skipped by the cron.
- Failed poll and sync jobs are recorded through worker-task audit events.

## Tests

Add focused automated coverage:

- Freshness decision tests:
  - no rows returned
  - no new date and no incomplete window
  - new incomplete window queues `dataState: "all"`
  - existing incomplete window finalizes with `dataState: "final"`
  - latest final date advances without incomplete metadata
  - repeated incomplete window is deduped
  - heavy stage is skipped when budget is unavailable
  - rate-limit failure queues nothing
- Cron/schedule tests:
  - `gsc-freshness-poll` registers with `0 */3 * * *`
  - connected properties queue poll jobs with delay jitter
  - skipped properties without GSC connections are counted
  - worker-task audit events include scheduled, queued, completed, and failed
    paths
- Incremental sync tests:
  - `dataState: "all"` is passed to the GSC client
  - `levelStage: "light"` syncs only the four lightweight levels
  - `levelStage: "heavy"` syncs only deferred heavy levels
  - incomplete rows are upserted with freshness metadata
  - `dataState: "final"` overwrites the same keys with finalized metadata
  - final sync reruns deterministic derived-data refresh for the affected window
- API/UI contract tests:
  - project sync/performance responses include aggregated freshness state
  - UI renders the incomplete-data notice when `status === "incomplete"`

No temporary dev server, Docker container, or runtime instance should be started
for this work. Verify with targeted unit tests or against services already
running.

## Non-Goals

- Do not remove the existing daily GSC sync.
- Do not create separate incomplete-data hypertables.
- Do not preserve a historical log of every incomplete value at T1.
- Do not add per-row incomplete badges to every chart/table in this iteration.

## Open Questions

None.
