# SERP Keyword Fetch Frequency

## Problem

Every active `serp_keywords` technical unit is fetched from DataForSEO daily, regardless of how volatile that term's ranking actually is. Low-priority or stable keywords cost the same as high-priority ones. Users need a way to reduce fetch frequency for terms that don't need daily tracking, to cut DataForSEO cost.

## Data model

Add `fetch_frequency` column to `serp_keywords`:

```sql
ALTER TABLE serp_keywords ADD COLUMN fetch_frequency TEXT NOT NULL DEFAULT 'medium';
```

Values: `low` | `medium` | `high`, defined in code (Zod/TS enum in `packages/types/`), not a Postgres enum type — matches existing convention (no DB-level enums).

Frequency lives on `serp_keywords` (the technical unit), not `tracked_keywords`. One `serp_keywords` row is the shared fetch target for every project tracking that (normalized_keyword, location_code, language_code, device) tuple — a single frequency setting per technical unit is correct and avoids any cross-project conflict-resolution logic.

Backfill: all existing rows get `fetch_frequency = 'medium'` via the column default.

Meaning:
- `high` = daily (current behavior, unchanged)
- `medium` = weekly
- `low` = monthly

## Cadence logic

`server/workers/processors/serp-enqueue.ts` keeps the existing daily-cron entry point (`processSerpEnqueue`, fired by `scheduleDailySerpTracking` at 4am UTC). The "all active units" branch (used when no explicit `serpKeywordIds` are passed — i.e. the cron path) adds a staleness filter on top of `active = true`:

- `high`: always due
- `medium`: due if `lastEnqueuedAt` is `null` or ≥ 7 days ago
- `low`: due if `lastEnqueuedAt` is `null` or ≥ 30 days ago

This is a rolling window computed off `lastEnqueuedAt`, not a fixed calendar day — it self-heals if a cron run or worker is missed (a skipped weekly keyword just fetches on the next daily check once it crosses the threshold), and requires no new cron schedules.

The explicit-`serpKeywordIds` branch (used for first-measurement-on-add and any manual/admin trigger) is unaffected — it always enqueues the given IDs regardless of frequency, since those are deliberate one-off requests.

`lastEnqueuedAt` continues to be the single staleness signal already written after every enqueue; no new tracking column needed.

## API changes

- `updateTrackedKeyword` (`server/utils/serp-keywords.ts`) and `PATCH /api/projects/[cuid]/tracked-keywords/[id]` accept an optional `fetchFrequency` field. Since frequency lives on the technical unit, the write targets `serp_keywords` (via the tracked keyword's `serpKeywordId`), not the `tracked_keywords` row.
- `listTrackedKeywordDtos` and `getTrackedKeywordDetail` join in `fetchFrequency` from `serp_keywords` so API responses expose it (`TrackedKeywordDto` / `KeywordRankingDetail` types gain the field).
- New endpoint: `POST /api/projects/[cuid]/tracked-keywords/bulk-frequency`
  - Body: `{ ids: string[] (tracked-keyword cuids), fetchFrequency: "low" | "medium" | "high" }`
  - Resolves cuids → `trackedKeywords` rows scoped to the authenticated user's project → their `serpKeywordId`s, then issues one `UPDATE serp_keywords SET fetch_frequency = ... WHERE id IN (...)`.
  - Returns `{ ok: true, updated: number }`.

## UI changes

- Add a frequency select (low/medium/high) to the existing per-keyword edit surface (same place `active`/`targetPageId` are currently editable in the tracked-keywords list/dialog).
- Add row multi-select to the tracked-keywords list plus a bulk action ("Set fetch frequency") that calls the new bulk endpoint — this is the "cluster keywords" entry point for applying a tier to many keywords at once.
- i18n labels for the three tiers (DE/EN), following the existing pattern used for other SERP KPI labels.

## Out of scope

- No per-project frequency override (rejected in favor of technical-unit-level frequency).
- No new cron schedules — reuses the existing daily 4am UTC cron.
- No UI for viewing/estimating cost savings from tier changes.
