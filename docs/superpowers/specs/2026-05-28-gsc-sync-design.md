# GSC sync design — rankheld-aio v2

Date: 2026-05-28  
Status: Accepted

## 1. OAuth flow (per-user)

Sequence:

1. User clicks "Connect Google Search Console" in project settings
2. `GET /api/gsc/oauth/start?projectCuid=...` — builds google-auth-library URL with scopes `['https://www.googleapis.com/auth/webmasters.readonly']` + `state` parameter (signed JWT carrying `{ userId, projectCuid, csrfToken, nonce }`)
3. Browser → Google consent screen
4. `GET /api/gsc/oauth/callback?code=...&state=...` — verify state JWT, exchange code for `{ access_token, refresh_token, expiry }`
5. Encrypt tokens with AES-256-GCM using `GSC_TOKEN_ENC_KEY` env var
6. Upsert `gsc_connections` (one row per (userId, googleAccountEmail) pair)
7. Call `webmasters.sites.list()` to fetch user's verified properties
8. Render property picker; user selects → `POST /api/gsc/properties` creates `project_gsc_properties` row
9. Enqueue 7 `gsc:backfill` jobs (one per level)

## 2. GSC client wrapper

Location: `server/workers/lib/gsc-client.ts`

Wraps `googleapis` `webmasters.searchanalytics.query()` per level. Handles:

- Pagination (rowLimit 25000, startRow increments)
- Auto-refresh access token (decrypt, call oauth2Client.refreshAccessToken(), re-encrypt new token + expiry)
- Rate-limit token bucket before every request
- Error classification (GscQuotaError, GscAuthError, GscPropertyNotFoundError)

Public surface:

```ts
class GscClient {
  async query(
    level: GscLevel,
    opts: { propertyUrl; startDate; endDate; startRow },
  ): Promise<GscQueryResponse>;
  async listSites(): Promise<GscSite[]>;
}
```

## 3. Backfill workflow

Per `project_gsc_properties` creation:

- Enqueue 7 `gsc:backfill` BullMQ jobs (one per level)
- Each job carries: `{ projectGscPropertyId, level, dateRangeStart, dateRangeEnd }`
- Job iterates date range in chunks:
  - Day chunks for high-cardinality levels (`daily_query_page`, `daily_query_country`, `daily_page_country`)
  - Month chunks for low-cardinality (`daily`, `daily_country`)
- Per chunk: paginated `gscClient.query(...)` with rowLimit 25000, looping until response < rowLimit
- Per response: bulk upsert into T1 hypertable via `INSERT ... ON CONFLICT (...) DO UPDATE`
- After each chunk: `sync_jobs.payload.lastSuccessfulDate` updated for resumability

Resumability: if worker crashes, next attempt reads `lastSuccessfulDate` and skips ahead.

Progress events: `publishProgress({ type: 'gsc:backfill:progress', ... })` after each chunk, throttled per ADR-008.

## 4. Incremental workflow

Cron: `0 2 * * *` (02:00 UTC daily). Per active `project_gsc_properties`:

- For each of 7 levels, fetch `[today-5d, today-3d]` window with `dataState: 'all'`
- Same upsert semantics as backfill
- After all 7 levels complete: emit `t2:derive` job

Why 5-day window with 3-day trailing edge: GSC's data freshness lag is ~2–3 days; numbers continue adjusting for ~3 days after first reported. The overlap re-fetch catches all adjustments.

Idempotency: Redis NX key `sync:gsc:{projectGscPropertyId}:{level}:{startDate}:{endDate}` set before fetch, TTL 24h. If already set, job exits as no-op.

## 5. Rate limiting

Two layers:

- **Global token bucket**: `gsc:rate-limit:global` — capacity 1200 (GSC's per-OAuth-project QPM), refill 20/sec
- **Per-user soft cap**: `gsc:rate-limit:{userId}` — capacity 60, refill 1/sec

Lua script for atomic decrement.

On token-not-available, worker waits backoff (50–200ms) and retries.

## 6. Upsert semantics

T1 raw tables overwrite via `INSERT ON CONFLICT DO UPDATE` because GSC's late adjustments need to land. History of "what GSC said" is deliberately not preserved at T1 (ADR-006 — cost-benefit unfavorable). History of derived KPIs lives in T2 (ADR-002).

## 7. Post-sync chain

`gsc:incremental` completion → enqueues `t2:derive(projectGscPropertyId, dateRange)` → on T2 completion → enqueues `cache:warm(projectId)` → emits `cache:warmed` SSE event.

Each worker step calls `publishProgress(...)` at start/checkpoint/completion per realtime-events spec.

## 8. Error handling

- **401 (token expired)**: GscClient triggers refresh-token flow; retries original call
- **403 quota_exceeded**: emit `gsc:backfill:failed`, set `project_gsc_properties.lastSyncStatus = 'error'`
- **404 / property not found**: mark `lastSyncStatus = 'property_missing'`; admin notification; no auto-retry
- **5xx**: BullMQ default 3 retries with exponential backoff (1m, 5m, 30m)
- **Malformed response**: log + alert; row skipped, sync continues

## 9. Tests

Unit (Vitest):

- Pagination edge cases (exact 25K rows; response empty; partial last page)
- Rate-limit Lua script: token-not-available, refill correctness
- OAuth refresh on 401
- Error classification

Integration:

- `nock`-mocked GSC API + real Postgres+Timescale + Redis container
- Verify upsert behavior with adjusted values
- Verify resumability after simulated mid-chunk crash
- Verify idempotency: same job dispatched twice produces one set of rows

## 10. Open questions

None.

## Related

- [ADR-001](../../architecture/decisions/ADR-001-timescaledb-not-clickhouse.md)
- [ADR-003](../../architecture/decisions/ADR-003-seven-hypertables-per-gsc-level.md)
- [ADR-006](../../architecture/decisions/ADR-006-event-tables-for-time-travel.md)
- [Data model spec](./2026-05-28-data-model-design.md)
- [Realtime events spec](./2026-05-28-realtime-events-design.md)
