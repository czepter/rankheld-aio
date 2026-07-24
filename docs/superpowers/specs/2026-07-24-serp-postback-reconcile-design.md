# SERP Postback Reconcile (Fallback Import)

## Problem

A confirmed production bug (fixed separately, commit `14d946c`) made the DataForSEO postback callback fail on 100% of requests for an unknown period: every completed SERP task showed cost charged and `postback_url` returning `400` in DataForSEO's own delivery log, yet no rankings ever landed. More generally, postback delivery is inherently best-effort — network blips, a redeploy mid-request, or any future regression in the postback handler can silently drop results with no retry. There is currently no mechanism to notice or recover from a dropped postback; the only signal is a human noticing missing data days later.

`queues.serpReconcile` (in `server/workers/queues.ts`) was already scaffolded for exactly this ("serpReconcile is the postback fallback") but has no processor, no cron schedule, and no manual trigger — this spec implements it.

## Scope

Covers both DataForSEO task families that use the postback/task-queue mechanism:
- SERP rank tracking (`/v3/serp/google/organic/*`)
- Search volume / Keywords Data (`/v3/keywords_data/google_ads/search_volume/*`)

## Architecture

Two independent sweeps, run by one processor (`processSerpReconcile`), on a 30-minute cron. Both sweeps import results through the *same* parsing/upsert code path the postback handler uses today — extracted into shared helpers so there is exactly one way rankings/volume data enters the database, not two.

### Sweep 1 — `tasks_ready` (primary; covers SERP + volume)

DataForSEO's Standard queue exposes a `tasks_ready` endpoint per task family: it lists every completed-but-not-yet-retrieved task account-wide. A task stays on this list until `task_get` is called on it — it is DataForSEO's own "you never picked this up" registry, so this sweep needs no bookkeeping of our own.

Each run:
1. `GET /v3/serp/google/organic/tasks_ready` → for each `{id, tag}` returned, call `GET /v3/serp/google/organic/task_get/advanced/{id}`, parse with the existing `parseSerpPayload`, and import via a new shared `importSerpResult(payload)` helper (extracted from the postback handler's current inline logic: raw-storage write, `serp_rankings` upsert, `serp_keywords.last_measured_at` update, `worker_task_events` audit row, `serp-measurement-complete` event fan-out to tracking projects).
2. `GET /v3/keywords_data/google_ads/search_volume/tasks_ready` → for each ready task, call the matching `task_get/advanced/{id}`, parse with `parseVolumePayload`, and import via a new shared `importVolumeResult(payload)` helper (extracted from the postback handler's volume branch: per-row `keyword_search_volume` upsert, skip-and-warn on missing location/language, `worker_task_events` audit row).

SERP rows self-identify via the existing `tag` field (`runCuid:serpKeywordId`, already present on every task since `buildSerpTaskPostBody` sets it) — no new column needed for this sweep. Volume rows self-identify via the keyword/location/language embedded directly in each result row — also no new column needed.

### Sweep 2 — stale direct-ID check (secondary; SERP only)

Catches a task that expired off `tasks_ready` before sweep 1 ever polled it (e.g. cron was down, or DataForSEO's retention window is shorter than assumed).

- Add `provider_task_id` (nullable `TEXT`) to `serp_keywords`, written by `processSerpEnqueue` right alongside the existing `last_enqueued_at` update (per-row, since `enqueue()` already returns each input's `providerTaskId` from DataForSEO's `task_post` response — this data is already available and simply wasn't being kept).
- Reconcile query: `serp_keywords` rows where `provider_task_id IS NOT NULL AND last_enqueued_at < now() - interval '30 minutes' AND (last_measured_at IS NULL OR last_measured_at < last_enqueued_at)`.
- For each match, call `task_get/advanced/{provider_task_id}` directly and import via the same `importSerpResult` helper.

Not extended to volume: volume tasks batch many keywords per task with no natural 1:1 "unit" row to hang a per-task stale-check off of (a single volume task covers an entire location+language batch), and sweep 1 already fully covers volume since its result rows are self-describing. This asymmetry is intentional, not an oversight.

### Idempotency

Both sweeps write through the exact `onConflictDoUpdate` keys the postback handler already uses:
- `serp_rankings` on `(serp_keyword_id, date)`
- `keyword_search_volume` on `(normalized_keyword, location_code, language_code)`

A task reconciled here that *also* eventually arrives via a working postback (or vice versa) is a harmless overwrite with identical data, not a duplicate row.

### Error handling

Each sweep loop wraps its per-task `task_get` + import in try/catch — one malformed or failed task_get must not abort the rest of the run. Failures are logged via the existing `recordWorkerTaskEvent` pattern (`eventType: "failed"`) with the task's provider ID for traceability; the job itself always resolves (never rejects) so BullMQ doesn't retry-storm on a single bad task.

### Refactor: shared import helpers

`server/api/serp/postback/[secret].post.ts` currently inlines both the SERP and volume import logic directly in the route handler. This spec extracts:
- `importSerpResult(payload: unknown): Promise<{ ok: true } | { ok: false; reason: "unresolved-tag" }>` — the current SERP branch (raw-storage write, `serp_rankings` upsert, `serp_keywords` update, audit, event fan-out), unchanged in behavior.
- `importVolumeResult(payload: unknown): Promise<{ rows: number; upserted: number }>` — the current volume branch.

Both live in `server/utils/serp-import.ts` (new file). The postback handler becomes a thin wrapper: verify secret → decode body → `isVolumePostback(payload) ? importVolumeResult(payload) : importSerpResult(payload)`. The reconcile processor calls the same two functions directly with each `task_get` response. No behavior change for the postback path — this is a pure extraction, covered by re-running the existing postback test suite unmodified.

## Data model

```sql
ALTER TABLE serp_keywords ADD COLUMN IF NOT EXISTS provider_task_id TEXT;
```

No index needed: the reconcile query filters on `last_enqueued_at`/`last_measured_at` (already indexed via `serp_keywords_active_idx`) and only reads `provider_task_id` for matched rows.

## Scheduling

- New cron entry in `server/workers/lib/cron-scheduler.ts`: `scheduleSerpReconcile()`, every 30 minutes, following the existing `scheduleGscFreshnessProbe` (3-hourly) pattern for structure (recordWorkerTaskEvent scaffolding, try/catch, logging).
- New queue worker registration for `serp-reconcile` in `server/workers/index.ts` (the queue already exists in `queues.ts`; only the processor/worker/cron wiring is missing).
- Manual trigger: `POST /api/admin/dataforseo/reconcile.post.ts`, following the exact pattern of the existing `locations-sync.post.ts` (`requireAdmin` guard, direct `queues.serpReconcile.add(...)` with `triggeredBy: "admin-manual"`, no per-project fan-out). A "Reconcile now" button added to `app/pages/admin/dataforseo.vue` alongside the existing sync button.

## Out of scope

- No UI surfacing of reconcile results/history beyond the existing `worker_task_events` audit trail (already viewable via existing admin worker-task infrastructure).
- No change to the primary postback path's reliability beyond the already-fixed h3 Uint8Array bug — this is a safety net, not a replacement for postback working correctly.
- No reconcile coverage for the volume per-task stale-ID sweep (see Sweep 2 rationale above).
