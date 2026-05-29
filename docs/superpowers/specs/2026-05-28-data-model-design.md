# Data model design — rankheld-aio v2

Date: 2026-05-28  
Status: Accepted

## 1. Identity pattern

- All transactional (non-hypertable) tables: `BIGSERIAL id` PRIMARY KEY + `TEXT cuid UNIQUE NOT NULL`
- CUID generation: `@paralleldrive/cuid2` `createId()`
- Foreign keys reference `id` (the BIGINT); API URLs use `cuid`
- Hypertables: no `id`/`cuid` — natural composite keys
- Better Auth's `user.id` is TEXT (Better Auth's schema); FKs to it stay TEXT

Shared Drizzle helper (place in `server/db/helpers.ts`):

```ts
import { bigserial, text } from "drizzle-orm/pg-core";
import { createId } from "@paralleldrive/cuid2";

export const idColumns = {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  cuid: text("cuid")
    .notNull()
    .unique()
    .$defaultFn(() => createId()),
};
```

## 2. Core domain (transactional) tables

**projects** — owns `rootUrl`, `cwvDeviceProfile` (default 'mobile'), `cwvEnabled` (default true), `renderingMode` (default 'auto'), `renderingDetectedAt` (nullable), `createdAt`, `updatedAt`

**gsc_connections** — per-user OAuth grants; `userId` (text FK to user.id), `googleAccountEmail`, `accessTokenEncrypted`, `refreshTokenEncrypted`, `scopes` (text array), `expiresAt`

**project_gsc_properties** — optional N:0/1+ attachment per project; `projectId` (FK), `gscConnectionId` (FK), `propertyUrl`, `propertyType` ('domain' | 'url-prefix'), `backfillMonths` (default 3), `lastSyncAt`, `lastSyncStatus`; unique on (projectId, propertyUrl)

**pages** — current-state; `projectId` (FK), `url` NOT NULL, `originalUrl`, `source` ('gsc' | 'sitemap' | 'both'), `statusCode` (nullable), `redirectChain` (jsonb array), `renderingMode` (nullable: 'static' | 'dynamic'), `firstSeenAt`, `lastCheckedAt`, `lastCwvRunAt`; unique on (projectId, url)

**sitemaps** — per-project registry; `projectId` (FK), `url`, `isIndex` (boolean), `lastFetchedAt`, `fetchStatus`, `urlCount`

**sync_jobs** — durable state-machine; `projectId` (FK nullable), `projectGscPropertyId` (FK nullable), `kind` (text), `status` ('pending' | 'running' | 'completed' | 'failed' | 'cancelled'), `startedAt`, `completedAt`, `errorMessage`, `payload` (jsonb), `bullJobId`

## 3. T1 raw hypertables — GSC (7 tables)

All share common columns plus dimension-specific ones. Hypertable on `date` (7-day chunks), compression after 30d.

**gsc_daily** — `projectGscPropertyId`, `date`, `clicks`, `impressions`, `ctr`, `position`, `fetchedAt`

**gsc_daily_query** — + `query` (text)

**gsc_daily_page** — + `pageId` (BIGINT FK to pages.id, nullable) + `pageUrl` (text NOT NULL, denormalized)

**gsc_daily_query_page** — + `query`, `pageId`, `pageUrl`

**gsc_daily_country** — + `country` (ISO-3166-1 alpha-3)

**gsc_daily_query_country** — + `query`, `country`

**gsc_daily_page_country** — + `pageId`, `pageUrl`, `country`

Unique constraint per table on `(projectGscPropertyId, date, ...dims)`. Index on `(projectGscPropertyId, date DESC, clicks DESC)` for dashboard top-queries.

## 4. T1 raw hypertable — CWV

**cwv_runs** — `projectId`, `pageId` (FK), `capturedAt` (partition column), `device` ('mobile' | 'desktop'), `lcp`, `inp`, `cls`, `fcp` (real, nullable on failure), `perfScore`, `a11yScore`, `bpScore`, `seoScore` (real, nullable), `lighthouseVersion`, `runDurationMs`, `errorMessage`, `rawJsonUrl` (unstorage path, nullable)

Hypertable on `capturedAt`, compress after 90d. Index on `(projectId, pageId, capturedAt DESC)`.

## 5. Event hypertables for time-travel (per ADR-006)

**page_state_events** — `projectId`, `pageId`, `capturedAt`, `statusCode`, `redirectChain` (jsonb), `finalUrl`, `errorMessage`. Hypertable on `capturedAt`.

**sitemap_fetch_events** — `projectId`, `sitemapId`, `capturedAt`, `fetchStatus`, `urlCount`, `newUrls`, `removedUrls`, `errorMessage`.

**sitemap_url_membership_events** — `projectId`, `sitemapId`, `pageUrl`, `capturedAt`, `event` ('added' | 'removed'). Query: `SELECT pageUrl FROM sitemap_url_membership_events WHERE project_id=X AND event='removed' AND captured_at > now() - INTERVAL '30 days'`.

**Dual-write pattern** (worker code):

```ts
await db.transaction(async (tx) => {
  await tx.insert(pageStateEvents).values({
    projectId,
    pageId,
    statusCode,
    redirectChain,
    finalUrl,
    errorMessage,
  });
  await tx
    .update(pages)
    .set({ statusCode, redirectChain, lastCheckedAt: new Date() })
    .where(eq(pages.id, pageId));
});
```

## 6. T2 bitemporal derived hypertables (per ADR-002)

**project_snapshots** — `projectId`, `validForDate`, `calculatedAt`, `totalClicks`, `totalImpressions`, `avgPosition`, `avgCtr`, `topQueriesPayload` (jsonb), `topPagesPayload` (jsonb). Append-only.

**query_snapshots** — `projectId`, `query`, `validForDate`, `calculatedAt`, `clicks`, `impressions`, `position`, `ctr`.

**page_snapshots** — `projectId`, `pageId`, `validForDate`, `calculatedAt`, `clicks`, `impressions`, `position`, `ctr`.

**query_volatilities** — `projectId`, `query`, `windowDays` (7|28|90), `validForDate`, `calculatedAt`, `positionDelta`, `clicksDelta`, `impressionsDelta`, `volatilityScore`.

All hypertables on `validForDate`, compress after 90d. No retention policy (T2 is forever).

Time-travel query:

```sql
SELECT * FROM project_snapshots
WHERE project_id = $1 AND valid_for_date = $2 AND calculated_at <= $3
ORDER BY calculated_at DESC LIMIT 1;
```

## 7. Migration strategy

- Drizzle generates table DDL via `drizzle-kit generate`
- Hand-written follow-up migrations wrap each hypertable with `SELECT create_hypertable(...)`, `ALTER TABLE ... SET (timescaledb.compress, ...)`, `add_compression_policy(...)`
- Convention: Drizzle migrations in `server/db/migrations/postgres/`; Timescale-specific in `*-timescale.sql` suffix

## 8. Enum-as-text pattern

No `pgEnum`. All categorical columns are `text` with Zod enums in `shared/types/`.

Enum-text columns:

- `projects.cwvDeviceProfile`: 'mobile' | 'desktop' | 'both'
- `projects.renderingMode`: 'auto' | 'static' | 'dynamic'
- `pages.source`: 'gsc' | 'sitemap' | 'both'
- `pages.renderingMode`: 'static' | 'dynamic' (nullable)
- `project_gsc_properties.propertyType`: 'domain' | 'url-prefix'
- `sync_jobs.kind`: 'gsc:backfill' | 'gsc:incremental' | 'page:discovery' | 'page:status-check' | 'cwv:scheduled' | 'cwv:on-discovery' | 't2:derive' | 'cache:warm' | 'rendering-detect'
- `sync_jobs.status`: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'
- `cwv_runs.device`: 'mobile' | 'desktop'
- `sitemap_url_membership_events.event`: 'added' | 'removed'

Zod definitions in `shared/types/enums.ts`.

## 9. Indexes by query pattern

- Top queries: `(project_gsc_property_id, date DESC, clicks DESC)`
- Top pages: same pattern on page hypertables
- Latest page state: `(page_id, captured_at DESC)`
- Sitemap URL diffs: `(project_id, sitemap_id, captured_at DESC)`
- Project snapshot lookup: `(project_id, valid_for_date DESC, calculated_at DESC)`

## 10. Storage size estimates

Rough projections at 100 accounts × 10K queries × 1K pages × 16 months for the heaviest level (`gsc_daily_query_page`):

- Daily row count: ~1M rows/day/property
- Annual: ~365M rows/property; ~36B rows/100 properties
- After columnar compression (10–20× ratio): 1.8–3.6B rows — within Timescale's reasonable range
- Event hypertables: ~1.2M rows/year (trivial)
- T2 snapshots: ~365 rows/year/project (trivial)

## Open questions

None.
