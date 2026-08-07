# SERP Keyword Fetch Frequency

## Problem

Every active `serp_keywords` technical unit is fetched from DataForSEO daily, regardless of how volatile that term's ranking actually is. Low-priority or stable keywords cost the same as high-priority ones. Users need a way to reduce fetch frequency for terms that don't need daily tracking, to cut DataForSEO cost.

## Data model

Add `fetch_frequency` to **both** tables — one is the user's per-project choice, the other is the derived fetch cadence actually used:

```sql
ALTER TABLE tracked_keywords ADD COLUMN fetch_frequency TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE serp_keywords   ADD COLUMN fetch_frequency TEXT NOT NULL DEFAULT 'medium';
```

Values: `low` | `medium` | `high`, ordered `low < medium < high`, defined in code (Zod/TS enum in `packages/types/`), not a Postgres enum type — matches existing convention (no DB-level enums).

- `tracked_keywords.fetch_frequency` — set by the project. Each project tracking a given term picks its own tier independently.
- `serp_keywords.fetch_frequency` — **derived**, not directly user-editable: the max (fastest) `fetch_frequency` across every `tracked_keywords` row referencing that unit. This is what the enqueue cron actually reads. Since one `serp_keywords` row is the shared fetch target for every project tracking that (normalized_keyword, location_code, language_code, device) tuple, the resolved cadence must satisfy the most demanding project — a project asking for daily can't be silently downgraded because another project tracking the same term only wants monthly.

Recompute trigger: whenever a `tracked_keywords` row is inserted, has its `fetch_frequency` changed, or is deleted/deactivated, recompute the owning `serp_keywords.fetch_frequency` as `MAX(fetch_frequency)` over its still-active `tracked_keywords`. If no active tracked keywords remain (shouldn't normally happen while `serp_keywords.active = true`, but defensively), fall back to `'medium'`.

Backfill: all existing rows on both tables get `fetch_frequency = 'medium'` via the column default.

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

New helper `recomputeSerpKeywordFrequency(serpKeywordId)` in `server/utils/serp-keywords.ts`: computes `MAX(fetch_frequency)` over active `tracked_keywords` referencing that unit (fallback `'medium'` if none), writes it to `serp_keywords.fetch_frequency`. Called after any write that can change the resolved cadence:

- `createTrackedKeywords` (`server/utils/serp-keywords.ts`, backs `POST /api/projects/[cuid]/tracked-keywords`): new tracked keyword rows carry the project's chosen `fetchFrequency` (input field, default `'medium'`); after insert, recompute the affected `serp_keywords` unit(s).
- `updateTrackedKeyword` and `PATCH /api/projects/[cuid]/tracked-keywords/[id]`: accept an optional `fetchFrequency` field, written to the `tracked_keywords` row itself. Also recompute on `active` toggling (deactivating a tracked keyword removes its vote from the max). After either change, call `recomputeSerpKeywordFrequency` for that row's `serpKeywordId`.
- `listTrackedKeywordDtos` and `getTrackedKeywordDetail` expose `fetchFrequency` from `tracked_keywords` (the project's own setting — this is what the UI shows/edits per keyword, not the resolved technical-unit value).
- New endpoint: `POST /api/projects/[cuid]/tracked-keywords/bulk-frequency`
  - Body: `{ ids: string[] (tracked-keyword cuids), fetchFrequency: "low" | "medium" | "high" }`
  - Scoped to the authenticated user's project. Updates `tracked_keywords.fetch_frequency` for the matching rows, collects the distinct `serpKeywordId`s touched, and calls `recomputeSerpKeywordFrequency` for each.
  - Returns `{ ok: true, updated: number }`.

## UI changes

- Add a frequency select (low/medium/high) to the existing per-keyword edit surface (same place `active`/`targetPageId` are currently editable in the tracked-keywords list/dialog).
- Add row multi-select to the tracked-keywords list plus a bulk action ("Set fetch frequency") that calls the new bulk endpoint — this is the "cluster keywords" entry point for applying a tier to many keywords at once.
- i18n labels for the three tiers (DE/EN), following the existing pattern used for other SERP KPI labels.

## Out of scope

- No UI surfacing the resolved technical-unit `fetch_frequency` (e.g. "another project tracking this term wants it daily too") — projects only see/edit their own tier.
- No new cron schedules — reuses the existing daily 4am UTC cron.
- No UI for viewing/estimating cost savings from tier changes.
