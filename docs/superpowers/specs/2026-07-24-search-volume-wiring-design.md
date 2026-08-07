# Search volume wiring — design

**Date:** 2026-07-24
**Status:** Approved, pending implementation plan

## Problem

`DataForSeoSerpProvider.enqueueVolume()` (added in the Phase 0/1 SERP commit
`4e22839`) has **zero callers** anywhere in the codebase — no cron, no
keyword-add hook, no worker consuming a volume queue. Search volume has
therefore **never** been fetched in any environment. The
`keyword_search_volume` table stays empty, and `SearchVolumeCell` renders blank.

Additionally, the DataForSEO postback receiver
(`server/api/serp/postback/[secret].post.ts`) only handles SERP payloads
(`parseSerpPayload`). Volume postbacks delivered to the same URL are parsed as
SERP, produce an unresolvable tag, and are dropped.

Wiring search volume is therefore three parts: (1) an enqueue trigger, (2)
postback routing + persistence, (3) Worker-Logs visibility.

## Intent (from the provider spec)

`docs/superpowers/specs/2026-07-15-dataforseo-serp-provider-design.md` §
"Suchvolumen":

- Keywords Data API endpoint
  `…/v3/keywords_data/google_ads/search_volume/task_post` (+ postback).
- **Device-independent** (Google Ads volume has no device concept).
- Up to 1000 keywords per task, grouped by one `location_code` +
  `language_code`.
- Returns `search_volume` (avg/month), `monthly_searches[]` (12-month trend),
  `cpc`, `competition_index`.
- **Fraction of SERP cost**; cadence is monthly, not daily → own, rarer trigger.

## Fetch unit

Volume is device-independent, so the fetch unit is the triple
`(normalizedKeyword, locationCode, languageCode)`. Active `serp_keywords` rows
that differ only by `device` collapse to a single triple. `keyword_search_volume`
is already keyed on exactly this triple
(`keyword_search_volume_unique`).

## Month-guard (core requirement)

A triple is **pending** when it is active and has no `keyword_search_volume` row
with `fetched_at >= date_trunc('month', now())`. The guard is applied on **both**
enqueue paths, so a triple is fetched at most once per calendar month regardless
of how often the cron runs or how often a keyword is (re-)added. This bounds
DataForSEO cost.

Pending-selection query (helper `selectPendingVolumeUnits`):

```sql
select distinct sk.normalized_keyword, sk.location_code, sk.language_code
from serp_keywords sk
left join keyword_search_volume kv
  on kv.normalized_keyword = sk.normalized_keyword
 and kv.location_code      = sk.location_code
 and kv.language_code      = sk.language_code
 and kv.fetched_at        >= date_trunc('month', now())
where sk.active = true
  and kv.normalized_keyword is null            -- no current-month row
  [and sk.id = any($ids)]                       -- explicit add path only
```

## Section 1 — Enqueue paths

Both paths funnel through **one** processor on the existing `serpVolume` queue
(queue name `"serp-volume"`), mirroring the SERP `serpEnqueue` → `processSerpEnqueue`
shape.

**Daily cron `daily-search-volume` (`0 6 * * *`).** After SERP (04:00) and
locations sync (05:00). Enqueues a single `serpVolume` job
`{triggeredBy:"daily-cron"}` and records `scheduled` + `completed` audit events.
Mirror of `scheduleDailySerpTracking`. Daily (not hourly) suffices: the guard is
monthly, and on-add first fetch covers immediacy, making a tighter interval
redundant.

**On keyword add.** `enqueueVolumeFirstMeasurement(serpKeywordIds)` — best-effort
(swallows errors like `enqueueSerpFirstMeasurement`), called in
`server/api/projects/[cuid]/tracked-keywords/index.post.ts` immediately after the
existing `enqueueSerpFirstMeasurement(result.serpKeywordIds)`. Enqueues a
`serpVolume` job carrying the explicit `serpKeywordIds`.

**Processor `processSerpVolumeEnqueue`** (`server/workers/processors/serp-volume-enqueue.ts`):

1. If `job.data.serpKeywordIds` present → resolve those; else → all active.
2. Reduce to pending triples via `selectPendingVolumeUnits` (month-guard always
   applied — even the explicit add path skips triples already fetched this month).
3. If none pending → `return { enqueued: 0 }`.
4. Batch pending triples ≤1000, grouped by `(locationCode, languageCode)` (outer
   slice caps each group at 1000; `buildVolumeTaskPostBody` already groups by
   loc+lang), call `provider.enqueueVolume(batch)`.
5. Return `{ enqueued }`.

Registered in `server/workers/index.ts` via
`createWorker("serp-volume", processSerpVolumeEnqueue, 2)` — the `serpVolume`
queue currently has no consumer.

Note: unlike SERP rows, volume has no per-unit `lastEnqueuedAt` column and needs
none — the month-guard reads `keyword_search_volume.fetched_at`, which the
postback writes. There is a within-month window between enqueue and postback
where a triple is enqueued but not yet persisted; a duplicate enqueue in that
window is acceptable (idempotent upsert, negligible cost) and not guarded
against, to avoid adding enqueue-tracking state.

## Section 2 — Postback handling

`server/api/serp/postback/[secret].post.ts` branches on the DataForSEO task
endpoint signature before parsing:

- **Volume** (task `data` identifies `keywords_data` / `search_volume`) →
  `parseVolume` → upsert each row into `keyword_search_volume`
  (`onConflictDoUpdate` on the unique triple, setting `searchVolume`, `cpc`,
  `competitionIndex`, `monthlySearches`, `fetchedAt = now()`) → record
  `search-volume-fetch` `completed` audit event (task-level, mirrors
  `serp-fetch`).
- **Else** → existing SERP path, unchanged.

**`parseVolume` extension.** `parseVolumePayload` currently returns per-row
`keyword` but not location/language (they live at task level). Extend it to
attach the task's `location_code` / `language_code` to each `VolumeResult`, and
add `locationCode: number` + `languageCode: string` to the `VolumeResult` type in
`provider.ts`. This keeps the postback handler able to key the upsert on the full
triple, and keeps parsing pure/unit-testable.

Volume results self-identify by triple, so — unlike SERP — no `tag` round-trip is
needed; `buildVolumeTaskPostBody` already sends no tag.

## Section 3 — Visibility (Worker-Logs)

Add `daily-search-volume` to the schedule registry so it appears in "Geplante
Läufe" with a manual "Jetzt starten", consistent with the `daily-serp-tracking`
and `monthly-dataforseo-locations-sync` cards:

- `workerTaskScheduleDefinitions` entry (`0 6 * * *`).
- `scheduleDirectQueueNames`: `"daily-search-volume": ["serp-volume"]`.
- `WorkerQueues` type already carries `serpEnqueue`/`dataforseoLocationsSync`;
  the manual-trigger single-fan-out branch is extended to also handle
  `daily-search-volume` (enqueue one `serpVolume` job).
- i18n `de`/`en` `names` keys.

## Files

**New:**

- `server/workers/processors/serp-volume-enqueue.ts` — `processSerpVolumeEnqueue`
- `server/utils/serp-volume-enqueue.ts` — `enqueueVolumeFirstMeasurement`
- pending-units query helper `selectPendingVolumeUnits` (in the processor file or
  a sibling `server/utils/serp-volume-pending.ts`)

**Modified:**

- `server/workers/lib/cron-scheduler.ts` — `scheduleDailySearchVolume`
- `server/workers/index.ts` — register worker + cron
- `server/api/projects/[cuid]/tracked-keywords/index.post.ts` — add volume first fetch
- `server/workers/lib/serp/dataforseo.ts` — `parseVolumePayload` carries loc/lang
- `server/workers/lib/serp/provider.ts` — `VolumeResult` gains `locationCode`/`languageCode`
- `server/api/serp/postback/[secret].post.ts` — volume vs SERP branch
- `server/utils/worker-task-schedules.ts` — registry + trigger branch
- `i18n/locales/de.ts`, `i18n/locales/en.ts` — labels

## Testing

- `parseVolumePayload`: extracts loc/lang from task data + per-row volume/monthly.
- `processSerpVolumeEnqueue`: explicit-ids vs all-active; month-guard skips
  already-fetched triples; device dedupe; ≤1000 batching; 0-pending → no enqueue.
- Postback route: volume payload → upsert + audit; SERP payload path unchanged.
- `worker-task-schedules`: registry includes `daily-search-volume`; manual
  trigger enqueues one `serp-volume` job.

## Out of scope

- Backfilling historical volume for existing keywords beyond the current month.
- Per-unit fetch-frequency tuning for volume (monthly cadence is fixed).
- SERP dispatch observability gaps (separate follow-up; this spec adds volume
  audit events but does not retrofit SERP enqueue logging).
