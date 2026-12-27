import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { db } from "#server/db";
import { sqlList } from "#server/repositories/sql-list";
import {
  pageStateEvents,
  pages,
  projectSitemaps,
  projects,
  sitemapUrlMembershipEvents,
} from "#server/db/schema.postgres";
import { subtractDaysIso } from "#server/utils/date-window";
import type { RecommendationRuleUrl } from "~~/shared/types/recommendations";
import { ONPAGE_EVENT_THRESHOLDS as LIMITS } from "~~/shared/utils/onpage-event-thresholds";

export type PageRow = typeof pages.$inferSelect;

export type PageOptionRow = {
  id: string;
  url: string;
  statusCode: number | null;
};

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): a project's pages
 * reduced to `{ id: cuid, url, statusCode }`, ordered ascending by url.
 * `statusCode` is included so callers can filter to "existing" pages (see
 * `classifyProjectPageLifecycle`) before offering them as picker options —
 * moved verbatim otherwise from the identical `db.select({ id: pages.cuid,
 * url: pages.url }).from(pages).where(and(eq(pages.projectId,
 * project.id))).orderBy(asc(pages.url))` call in
 * server/api/projects/[cuid]/pages/options.get.ts.
 */
export async function listOptionsByProjectId(
  projectId: number,
): Promise<PageOptionRow[]> {
  return db
    .select({ id: pages.cuid, url: pages.url, statusCode: pages.statusCode })
    .from(pages)
    .where(eq(pages.projectId, projectId))
    .orderBy(asc(pages.url));
}

/**
 * Every `pages` row for a project. Consumed by
 * server/services/performance/overview.ts to resolve page identities
 * (id/cuid/url/title/canonicalUrl) for `topPages`.
 */
export async function listByProjectId(projectId: number): Promise<PageRow[]> {
  return db.select().from(pages).where(eq(pages.projectId, projectId));
}

/**
 * Project pages matching either an id in `pageIds` or a url in `pageUrls`.
 * Filters in SQL rather than pulling every `pages` row for the project and
 * filtering in JS — consumed by
 * server/services/performance/queries-list.ts, which only ever needs the
 * small set of pages referenced by keyword targets or ranking rows, not the
 * project's entire page table.
 *
 * Returns `[]` without querying when both `pageIds` and `pageUrls` are
 * empty, matching the original `queries.get.ts`'s short-circuit.
 */
export async function findByProjectAndIdentifiers(
  projectId: number,
  pageIds: number[],
  pageUrls: string[],
): Promise<PageRow[]> {
  if (pageIds.length === 0 && pageUrls.length === 0) return [];

  return db
    .select()
    .from(pages)
    .where(
      and(
        eq(pages.projectId, projectId),
        pageIds.length > 0 && pageUrls.length > 0
          ? or(inArray(pages.id, pageIds), inArray(pages.url, pageUrls))
          : pageIds.length > 0
            ? inArray(pages.id, pageIds)
            : inArray(pages.url, pageUrls),
      ),
    );
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the `sampleSize`
 * most-recently-seen pages for a project, newest `lastSeenDate` first.
 * Moved verbatim from `sampleProjectPages` in
 * server/workers/processors/cwv-scheduled.ts. NULL `lastSeenDate` sorts
 * FIRST under Postgres's default NULLS FIRST for DESC — pinned as-is by
 * that processor's characterization test, not changed here.
 */
export async function sampleByProjectOrderedByLastSeen(
  projectId: number,
  sampleSize: number,
): Promise<Array<{ id: number; url: string }>> {
  return db
    .select({ id: pages.id, url: pages.url })
    .from(pages)
    .where(eq(pages.projectId, projectId))
    .orderBy(desc(pages.lastSeenDate))
    .limit(sampleSize);
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): a single page by id,
 * with just enough columns for the CWV-on-discovery worker (which only ever
 * reads `projectId`/`url` off the result). Moved from
 * `db.query.pages.findFirst({ where: eq(pages.id, pageId), with: { project:
 * true } })` in server/workers/processors/cwv-on-discovery.ts — the
 * original `with: { project: true }` join was fetched but never read
 * (only `page.projectId` was used), so it is dropped here rather than
 * ported: it has no observable effect on the processor's behavior.
 */
export async function findByIdWithProjectId(
  pageId: number,
): Promise<{ id: number; url: string; projectId: number } | null> {
  const rows = await db
    .select({ id: pages.id, url: pages.url, projectId: pages.projectId })
    .from(pages)
    .where(eq(pages.id, pageId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): a single page by id,
 * every column. Moved from `db.query.pages.findFirst({ where: eq(pages.id,
 * pageId), with: { project: true } })` in
 * server/workers/processors/page-status-check.ts — that call's `with: {
 * project: true }` join result is never read (only the plain `page.*`
 * columns are used by the processor), so it is dropped here rather than
 * ported: it has no observable effect on behavior.
 */
export async function findById(pageId: number): Promise<PageRow | null> {
  const rows = await db
    .select()
    .from(pages)
    .where(eq(pages.id, pageId))
    .limit(1);
  return rows[0] ?? null;
}

/** A project's page by its public id. */
export async function findByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<PageRow | null> {
  const rows = await db
    .select()
    .from(pages)
    .where(and(eq(pages.projectId, projectId), eq(pages.cuid, cuid)))
    .limit(1);
  return rows[0] ?? null;
}

export const PAGE_DISCOVERY_BATCH_SIZE = 1_000;

export type UpsertedPageRow = {
  id: number;
  url: string;
  inserted: boolean;
};

/**
 * ADDITIVE (sub-project 5): a single project page by exact url match. Moved
 * verbatim from the identical `db.query.pages.findFirst({ where: and(eq(
 * pages.projectId, projectId), eq(pages.url, url)) })` call, used three times
 * in server/workers/processors/page-discovery.ts.
 */
export async function findByProjectAndUrl(
  projectId: number,
  url: string,
): Promise<PageRow | null> {
  const rows = await db
    .select()
    .from(pages)
    .where(and(eq(pages.projectId, projectId), eq(pages.url, url)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Bulk lookup of project pages by exact URL, chunked by
 * `PAGE_DISCOVERY_BATCH_SIZE` to stay well under Postgres's bind-parameter
 * limit.
 */
export async function findByProjectAndUrls(
  projectId: number,
  urls: string[],
): Promise<PageRow[]> {
  if (urls.length === 0) return [];
  const result: PageRow[] = [];
  for (let i = 0; i < urls.length; i += PAGE_DISCOVERY_BATCH_SIZE) {
    const rows = await db
      .select()
      .from(pages)
      .where(
        and(
          eq(pages.projectId, projectId),
          inArray(pages.url, urls.slice(i, i + PAGE_DISCOVERY_BATCH_SIZE)),
        ),
      );
    result.push(...rows);
  }
  return result;
}

export async function listRefsByUrls(
  projectId: number,
  urls: string[],
): Promise<{ id: number; cuid: string; url: string }[]> {
  if (urls.length === 0) return [];
  return db
    .select({ id: pages.id, cuid: pages.cuid, url: pages.url })
    .from(pages)
    .where(and(eq(pages.projectId, projectId), inArray(pages.url, urls)));
}

/** A project's pages by cuid; a cuid of another project matches nothing. */
export async function findByProjectAndCuids(
  projectId: number,
  cuids: string[],
): Promise<PageRow[]> {
  if (cuids.length === 0) return [];
  return db
    .select()
    .from(pages)
    .where(and(eq(pages.projectId, projectId), inArray(pages.cuid, cuids)));
}

/**
 * ADDITIVE (sub-project 5): inserts a newly discovered page. Moved verbatim
 * from the identical `db.insert(pages).values({ projectId, url,
 * firstSeenDate, lastSeenDate })` call in
 * server/workers/processors/page-discovery.ts.
 */
export type NewPageInsert = {
  projectId: number;
  url: string;
  firstSeenDate: string;
  lastSeenDate: string;
};

export async function insertPage(values: NewPageInsert): Promise<void> {
  await db.insert(pages).values(values).execute();
}

/** Like `insertPage`, for a caller that may race the page discovery. */
export async function insertPageIfAbsent(values: NewPageInsert): Promise<void> {
  await db.insert(pages).values(values).onConflictDoNothing().execute();
}

/**
 * Bulk-inserts newly discovered pages, chunked by `PAGE_DISCOVERY_BATCH_SIZE`.
 * Uses `ON CONFLICT (project_id, url) DO UPDATE SET last_seen_date =
 * excluded.last_seen_date` so a concurrent worker inserting the same URL
 * between read and write still yields the row's `id`, preserves its original
 * `first_seen_date`, and reports `inserted: false` via `(xmax = 0)`. Callers
 * must deduplicate `values` on `(projectId, url)`.
 */
export async function upsertPagesBatch(
  values: NewPageInsert[],
): Promise<UpsertedPageRow[]> {
  if (values.length === 0) return [];
  const result: UpsertedPageRow[] = [];
  for (let i = 0; i < values.length; i += PAGE_DISCOVERY_BATCH_SIZE) {
    const written = await db
      .insert(pages)
      .values(values.slice(i, i + PAGE_DISCOVERY_BATCH_SIZE))
      .onConflictDoUpdate({
        target: [pages.projectId, pages.url],
        set: { lastSeenDate: sql`excluded.last_seen_date` },
      })
      .returning({
        id: pages.id,
        url: pages.url,
        // `xmax` is 0 for a row this statement inserted.
        inserted: sql<boolean>`(xmax = 0)`,
      });
    result.push(...written);
  }
  return result;
}

/**
 * ADDITIVE (sub-project 5): updates `lastSeenDate` for an already-discovered
 * page. Moved verbatim from the identical `db.update(pages).set({
 * lastSeenDate }).where(eq(pages.id, existingPage.id))` call in
 * server/workers/processors/page-discovery.ts.
 */
export async function updateLastSeenDate(
  pageId: number,
  lastSeenDate: string,
): Promise<void> {
  await db
    .update(pages)
    .set({ lastSeenDate })
    .where(eq(pages.id, pageId))
    .execute();
}

/**
 * Bulk-updates `lastSeenDate` for already-discovered pages, chunked by
 * `PAGE_DISCOVERY_BATCH_SIZE`.
 */
export async function updateLastSeenDateBatch(
  projectId: number,
  pageIds: number[],
  lastSeenDate: string,
): Promise<void> {
  if (pageIds.length === 0) return;
  for (let i = 0; i < pageIds.length; i += PAGE_DISCOVERY_BATCH_SIZE) {
    await db
      .update(pages)
      .set({ lastSeenDate })
      .where(
        and(
          eq(pages.projectId, projectId),
          inArray(pages.id, pageIds.slice(i, i + PAGE_DISCOVERY_BATCH_SIZE)),
        ),
      )
      .execute();
  }
}

/**
 * ADDITIVE (sub-project 5): the status-check result written back onto a page
 * after a crawl. Moved verbatim from the identical
 * `db.update(pages).set(pageUpdate).where(eq(pages.id, pageId))` call in
 * server/workers/processors/page-status-check.ts. `statusCode` etc. stay
 * optional so the "technical failure, keep last successful signals" branch
 * (which sends only `lastStatusCheckAt`/`updatedAt`) is representable.
 */
export type PageStatusCheckUpdate = {
  statusCode?: number | null;
  finalStatusCode?: number | null;
  finalUrl?: string | null;
  redirectCount?: number | null;
  xRobotsTag?: string | null;
  signalsCheckedAt?: Date;
  metaDescription?: string | null;
  h1Count?: number | null;
  h1Texts?: string[] | null;
  headingSequence?: string | null;
  wordCount?: number | null;
  contentHash?: string | null;
  imageCount?: number | null;
  imagesMissingAlt?: number | null;
  canonicalHeader?: string | null;
  internalLinkCount?: number | null;
  externalLinkCount?: number | null;
  htmlTruncated?: boolean | null;
  responseTimeMs?: number | null;
  contentType?: string | null;
  contentBytes?: number | null;
  canonicalUrl?: string | null;
  metaRobots?: string | null;
  title?: string | null;
  robotsBlocked?: boolean | null;
  lastStatusCheckAt: Date;
  updatedAt: Date;
};

export async function updateStatusCheckResult(
  pageId: number,
  values: PageStatusCheckUpdate,
): Promise<void> {
  await db.update(pages).set(values).where(eq(pages.id, pageId)).execute();
}

/**
 * ADDITIVE (sub-project 5): appends a `page_state_events` row. Moved
 * verbatim from the two identical `const { pageStateEvents } = await
 * import("#server/db/schema.postgres"); await db.insert(pageStateEvents)...`
 * dynamic-import call sites (success path and catch block) in
 * server/workers/processors/page-status-check.ts. Those were lazy loads on
 * error paths, not cycle-dodges — routing them through a repository call
 * keeps that surrounding error handling identical.
 */
export type PageStateEventInsert = typeof pageStateEvents.$inferInsert;

export async function insertPageStateEvent(
  values: PageStateEventInsert,
): Promise<void> {
  await db.insert(pageStateEvents).values(values).execute();
}

/**
 * ADDITIVE (sub-project 5): random sample of a project's distinct page URLs.
 * Moved verbatim from `sampleProjectUrls` in
 * server/workers/processors/rendering-detect.ts. The DISTINCT has to be
 * resolved in a subquery before `ORDER BY random()` is applied over it —
 * `.selectDistinct(...).orderBy(() => Math.random())` compiles to `ORDER BY
 * $1` (a bound parameter, not an expression over a selected column), which
 * Postgres rejects for `SELECT DISTINCT` with 42P10. That function's own
 * try/catch + `[]`-on-error fallback and `.filter((url) => url)` stay in the
 * service layer, not here.
 */
export async function randomDistinctUrlSample(
  projectId: number,
  sampleSize: number,
): Promise<string[]> {
  const distinctUrls = db
    .selectDistinct({ url: pages.url })
    .from(pages)
    .where(eq(pages.projectId, projectId))
    .as("distinct_urls");

  const sampledPages = await db
    .select({ url: distinctUrls.url })
    .from(distinctUrls)
    .orderBy(sql`random()`)
    .limit(sampleSize);

  return sampledPages.map((p) => p.url);
}

export type FirstSeenDailyCountRow = {
  date: unknown;
  count: unknown;
};

/**
 * Per-day count of pages first seen inside `[startDate, endDate]`. Page
 * first-seen has no country dimension, so this series is independent of any
 * country filter. Consumed by server/services/performance/overview.ts's
 * ranking trend.
 */
export async function firstSeenDailyCounts(
  projectId: number,
  startDate: string,
  endDate: string,
): Promise<FirstSeenDailyCountRow[]> {
  return db
    .select({
      date: sql`${pages.firstSeenDate}`,
      count: sql`COUNT(*)`,
    })
    .from(pages)
    .where(
      and(
        eq(pages.projectId, projectId),
        gte(pages.firstSeenDate, startDate),
        lte(pages.firstSeenDate, endDate),
      ),
    )
    .groupBy(sql`${pages.firstSeenDate}`)
    .execute();
}

/**
 * Period "reach" for new pages: total count of pages first seen inside
 * `[startDate, endDate]`. Mirrors
 * server/api/projects/[cuid]/overview.get.ts's `newPageReach` closure.
 */
export async function firstSeenCount(
  projectId: number,
  startDate: string,
  endDate: string,
): Promise<{ count: unknown } | undefined> {
  const [row] = await db
    .select({ count: sql`COUNT(*)` })
    .from(pages)
    .where(
      and(
        eq(pages.projectId, projectId),
        gte(pages.firstSeenDate, startDate),
        lte(pages.firstSeenDate, endDate),
      ),
    )
    .execute();
  return row;
}

export type SitemapMembershipRow = {
  sitemapId: string;
  capturedAt: Date;
};

const SITEMAP_MEMBERSHIP_LOOKBACK_DAYS = 90;

function sitemapMembershipLowerBound(): Date {
  const isoDate = subtractDaysIso(
    new Date().toISOString().slice(0, 10),
    SITEMAP_MEMBERSHIP_LOOKBACK_DAYS,
  );
  return new Date(`${isoDate}T00:00:00.000Z`);
}

/**
 * A sitemap the user ignored or removed no longer vouches for its pages, so
 * its membership rows are left out of every coverage lookup. The anti-join
 * keeps that to the one query, and a sitemap without a row there counts as
 * usual.
 */
function sitemapStillCounts(projectId: number) {
  return sql`not exists (
    select 1 from ${projectSitemaps}
    where ${projectSitemaps.projectId} = ${projectId}
      and ${projectSitemaps.url} = ${sitemapUrlMembershipEvents.sitemapId}
      and ${projectSitemaps.state} <> 'active'
  )`;
}

/**
 * Newest membership event per `(sitemap_id, page_url)` for active sitemaps
 * within the 90-day lookback window. Shared subquery for the live-membership
 * readers below so Postgres performs the `DISTINCT ON` reduction before
 * sending rows over the wire.
 */
function latestActiveSitemapMembershipSubquery(
  projectId: number,
  pageUrls: string[],
) {
  return db
    .selectDistinctOn(
      [
        sitemapUrlMembershipEvents.sitemapId,
        sitemapUrlMembershipEvents.pageUrl,
      ],
      {
        sitemapId: sitemapUrlMembershipEvents.sitemapId,
        pageUrl: sitemapUrlMembershipEvents.pageUrl,
        event: sitemapUrlMembershipEvents.event,
        capturedAt: sitemapUrlMembershipEvents.capturedAt,
      },
    )
    .from(sitemapUrlMembershipEvents)
    .where(
      and(
        eq(sitemapUrlMembershipEvents.projectId, projectId),
        inArray(sitemapUrlMembershipEvents.pageUrl, pageUrls),
        gte(
          sitemapUrlMembershipEvents.capturedAt,
          sitemapMembershipLowerBound(),
        ),
        sitemapStillCounts(projectId),
      ),
    )
    .orderBy(
      sitemapUrlMembershipEvents.sitemapId,
      sitemapUrlMembershipEvents.pageUrl,
      desc(sitemapUrlMembershipEvents.capturedAt),
    )
    .as("latest");
}

/**
 * Most recent live (last-event-wins, not superseded by a later "removed")
 * sitemap-membership event across any of a page's equivalent URLs —
 * consumed by server/services/performance/page-detail.ts to resolve
 * `discoveredVia` and page lifecycle state. Returns `undefined` without
 * querying when `pageUrls` is empty.
 */
export async function findLatestSitemapMembership(
  projectId: number,
  pageUrls: string[],
): Promise<SitemapMembershipRow | undefined> {
  if (pageUrls.length === 0) return undefined;

  const latest = latestActiveSitemapMembershipSubquery(projectId, pageUrls);

  const [row] = await db
    .select({
      sitemapId: latest.sitemapId,
      capturedAt: latest.capturedAt,
    })
    .from(latest)
    .where(eq(latest.event, "added"))
    .orderBy(desc(latest.capturedAt))
    .limit(1)
    .execute();

  return row;
}

/**
 * Batch version of `findLatestSitemapMembership` for list endpoints: which
 * of the given page URLs currently have a live ("added", not superseded by a
 * later "removed") sitemap-membership event, across any sitemap. One query
 * for a whole project's page set rather than one per page.
 */
export async function findLiveSitemapMembershipUrlSet(
  projectId: number,
  pageUrls: string[],
): Promise<Set<string>> {
  if (pageUrls.length === 0) return new Set();

  const latest = latestActiveSitemapMembershipSubquery(projectId, pageUrls);

  const rows = await db
    .selectDistinct({
      pageUrl: latest.pageUrl,
    })
    .from(latest)
    .where(eq(latest.event, "added"))
    .execute();

  return new Set(rows.map((row) => row.pageUrl));
}

/**
 * The latest non-null `final_url` per page, for the given pages of one
 * project: where a redirecting page actually ends up. One query for the whole
 * set; a page that never recorded a final URL is absent from the map.
 */
export async function findLatestFinalUrlsByPageIds(
  projectId: number,
  pageIds: number[],
): Promise<Map<number, string>> {
  if (pageIds.length === 0) return new Map();

  const rows = await db
    .selectDistinctOn([pageStateEvents.pageId], {
      pageId: pageStateEvents.pageId,
      finalUrl: pageStateEvents.finalUrl,
    })
    .from(pageStateEvents)
    .where(
      and(
        eq(pageStateEvents.projectId, projectId),
        inArray(pageStateEvents.pageId, pageIds),
        isNotNull(pageStateEvents.finalUrl),
      ),
    )
    .orderBy(pageStateEvents.pageId, desc(pageStateEvents.capturedAt))
    .execute();

  const finalUrls = new Map<number, string>();
  for (const { pageId, finalUrl } of rows) {
    if (finalUrl) finalUrls.set(pageId, finalUrl);
  }
  return finalUrls;
}

/**
 * The intermediate URLs of a stored `redirect_chain`. Rows hold either every
 * request as `{ url, status }` (page URL first, final response last) or, from
 * before that, a plain list of the intermediate URLs.
 */
export function readRedirectChain(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  if (value.every((entry) => typeof entry === "string")) return value;

  return value
    .slice(1, -1)
    .map((entry) => (entry as { url?: unknown } | null)?.url)
    .filter((url): url is string => typeof url === "string");
}

export type PageStatusEventRow = {
  capturedAt: Date;
  statusCode: number | null;
  finalStatusCode: number | null;
  redirectCount: number | null;
  xRobotsTag: string | null;
  redirectChain: string[];
  finalUrl: string | null;
  canonicalUrl: string | null;
  metaRobots: string | null;
  robotsBlocked: boolean | null;
  errorMessage: string | null;
};

/**
 * Most recent 20 `page_state_events` rows (crawl-status history) for a
 * single canonical page — consumed by
 * server/api/projects/[cuid]/pages/[slug].get.ts to build the page's status
 * timeline.
 */
export async function findRecentStatusEvents(
  projectId: number,
  pageId: number,
): Promise<PageStatusEventRow[]> {
  const rows = await db
    .select({
      capturedAt: pageStateEvents.capturedAt,
      statusCode: pageStateEvents.statusCode,
      finalStatusCode: pageStateEvents.finalStatusCode,
      redirectCount: pageStateEvents.redirectCount,
      xRobotsTag: pageStateEvents.xRobotsTag,
      redirectChain: pageStateEvents.redirectChain,
      finalUrl: pageStateEvents.finalUrl,
      canonicalUrl: pageStateEvents.canonicalUrl,
      metaRobots: pageStateEvents.metaRobots,
      robotsBlocked: pageStateEvents.robotsBlocked,
      errorMessage: pageStateEvents.errorMessage,
    })
    .from(pageStateEvents)
    .where(
      and(
        eq(pageStateEvents.projectId, projectId),
        eq(pageStateEvents.pageId, pageId),
      ),
    )
    .orderBy(desc(pageStateEvents.capturedAt))
    .limit(20)
    .execute();

  return rows.map((row) => ({
    ...row,
    redirectChain: readRedirectChain(row.redirectChain),
  }));
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the `{id,
 * projectId}` pairs server/api/admin/page-status-checks.post.ts needs to
 * enqueue a page-status-check job per page. Moved verbatim from that
 * adapter's inline `db.select().from(pages).execute()` call (unscoped) /
 * `db.select().from(pages).innerJoin(projects, eq(pages.projectId,
 * projects.id)).where(eq(projects.cuid, projectCuid)).execute()` call
 * (cuid-scoped) — both narrowed here to just the two columns the caller
 * actually reads off each row.
 */
export type PageIdAndProjectId = { id: number; projectId: number };

export async function listAllIdsAndProjectIds(): Promise<PageIdAndProjectId[]> {
  return db.select({ id: pages.id, projectId: pages.projectId }).from(pages);
}

export async function listIdsAndProjectIdsByProjectCuid(
  projectCuid: string,
): Promise<PageIdAndProjectId[]> {
  return db
    .select({ id: pages.id, projectId: pages.projectId })
    .from(pages)
    .innerJoin(projects, eq(pages.projectId, projects.id))
    .where(eq(projects.cuid, projectCuid));
}

/**
 * A project's pages whose URL matches the `ILIKE` pattern, shortest URL first.
 * The caller escapes the pattern.
 */
export async function searchByProject(
  projectId: number,
  pattern: string,
  limit: number,
) {
  return db
    .select({ id: pages.cuid, url: pages.url })
    .from(pages)
    .where(and(eq(pages.projectId, projectId), ilike(pages.url, pattern)))
    .orderBy(sql`length(${pages.url})`, asc(pages.url))
    .limit(limit);
}

/** All `pages` rows of the given projects. */
export async function countByProjectIds(projectIds: number[]): Promise<number> {
  if (projectIds.length === 0) return 0;
  const [row] = await db
    .select({ total: count() })
    .from(pages)
    .where(inArray(pages.projectId, projectIds));
  return Number(row?.total ?? 0);
}

/** `pages` rows per project, one query for all given projects. */
export async function countGroupedByProject(
  projectIds: number[],
): Promise<Array<{ projectId: number; total: number }>> {
  if (projectIds.length === 0) return [];
  const rows = await db
    .select({ projectId: pages.projectId, total: count() })
    .from(pages)
    .where(inArray(pages.projectId, projectIds))
    .groupBy(pages.projectId);
  return rows.map((row) => ({
    projectId: row.projectId,
    total: Number(row.total),
  }));
}

/* ── OnPage events ─────────────────────────────────────────────────────── */

export type PageIdentityRow = {
  id: number;
  cuid: string;
  url: string;
  title: string | null;
  firstSeenDate: string | null;
  createdAt: Date;
  /** The latest check, for events that compare a page with something else. */
  statusCode: number | null;
  redirectCount: number | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
};

/** What the events timeline needs to name a page, without the crawl columns. */
export async function listIdentitiesByProjectId(
  projectId: number,
): Promise<PageIdentityRow[]> {
  return db
    .select({
      id: pages.id,
      cuid: pages.cuid,
      url: pages.url,
      title: pages.title,
      firstSeenDate: pages.firstSeenDate,
      createdAt: pages.createdAt,
      statusCode: pages.statusCode,
      redirectCount: pages.redirectCount,
      metaRobots: pages.metaRobots,
      xRobotsTag: pages.xRobotsTag,
    })
    .from(pages)
    .where(eq(pages.projectId, projectId))
    .execute();
}

/** A page check against the one before it; times in epoch milliseconds. */
export type StatusTransitionRow = {
  pageId: number;
  capturedMs: number;
  prevCapturedMs: number;
  statusCode: number | null;
  errorMessage: string | null;
  prevStatusCode: number | null;
  prevErrorMessage: string | null;
  /**
   * The check may have ended in a redirect loop; only then is the chain read.
   * `prevLoopCandidate` is null for the first check inside the bound.
   */
  loopCandidate: boolean;
  prevLoopCandidate: boolean | null;
  redirectChain: Array<{ url: string; status: number }> | null;
};

/** What a check read of the content, the columns of `page_state_events`. */
export type ContentReading = {
  title: string | null;
  metaDescription: string | null;
  h1Texts: string[] | null;
  imagesMissingAlt: number | null;
  /** Of the whole page, as stored before the main content was read apart. */
  wordCount: number | null;
  /** Of the main content only. */
  contentHash: string | null;
  mainWordCount: number | null;
  contentInternalLinkCount: number | null;
  frameHash: string | null;
  frameInternalLinkCount: number | null;
  /** Rows are only comparable when they carry the same version. */
  extractionVersion: number | null;
  /** Of the whole document, so not bound to the extraction version. */
  headingSequence: string | null;
  canonicalHeader: string | null;
  contentType: string | null;
  htmlTruncated: boolean | null;
  contentBytes: number | null;
};

export type SignalTransitionRow = {
  pageId: number;
  capturedMs: number;
  statusCode: number | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  canonicalUrl: string | null;
  robotsBlocked: boolean | null;
  finalUrl: string | null;
  redirectCount: number | null;
  prevStatusCode: number | null;
  prevMetaRobots: string | null;
  prevXRobotsTag: string | null;
  prevCanonicalUrl: string | null;
  prevRobotsBlocked: boolean | null;
  prevFinalUrl: string | null;
  prevRedirectCount: number | null;
  title: string | null;
  prevTitle: string | null;
  content: ContentReading;
  prevContent: ContentReading;
};

/**
 * Checks whose status differs from the check before them, oldest first.
 * `page_state_events` is a hypertable, so the read is bounded below by
 * `since`; the first check inside that bound has no predecessor and so never
 * appears. The caller reads from a week before the period it shows, so the
 * first check of the period still has one.
 */
export async function listStatusTransitions(
  projectId: number,
  since: Date,
): Promise<StatusTransitionRow[]> {
  const rows = await db.execute<{
    page_id: number;
    captured_ms: number;
    prev_captured_ms: number;
    status_code: number | null;
    error_message: string | null;
    prev_status_code: number | null;
    prev_error_message: string | null;
    loop_candidate: boolean;
    prev_loop_candidate: boolean | null;
    redirect_chain: unknown;
  }>(sql`
    select page_id, captured_ms, prev_captured_ms, status_code, error_message,
      prev_status_code, prev_error_message, loop_candidate, prev_loop_candidate,
      case when loop_candidate then redirect_chain end as redirect_chain
    from (
      select *,
        lag(loop_candidate) over w as prev_loop_candidate
      from (
        select page_id,
          (extract(epoch from captured_at) * 1000)::float8 as captured_ms,
          (extract(epoch from lag(captured_at) over w) * 1000)::float8
            as prev_captured_ms,
          status_code, error_message, redirect_chain,
          lag(status_code) over w as prev_status_code,
          lag(error_message) over w as prev_error_message,
          -- A check that may have ended in a loop: its message says so
          -- ("REDIRECT_LOOP <url>", in old rows "Redirect loop at <url>"), the
          -- chain repeats a URL (compared loosely here, exactly in code), or
          -- it stopped at the hop limit. Only these carry their chain.
          (coalesce(error_message ~* 'redirect[ _]loop', false)
            or (jsonb_typeof(redirect_chain) = 'array'
              and jsonb_array_length(redirect_chain) > 1
              and (select count(*) <> count(distinct n) from (
                select regexp_replace(
                  regexp_replace(lower(hop ->> 'url'), ':(80|443)(/|$)', '\\2'),
                  '/+$', '') as n
                from jsonb_array_elements(redirect_chain) hop) chain))
            or (coalesce(redirect_count, 0) >= ${LIMITS.redirectMaxHops}
              and final_status_code between 300 and 399)
          ) as loop_candidate
        from page_state_events
        where project_id = ${projectId}
          and captured_at >= ${since.toISOString()}::timestamptz
        window w as (partition by page_id order by captured_at)
      ) c
      window w as (partition by page_id order by captured_ms)
    ) t
    where prev_captured_ms is not null
      and (status_code is distinct from prev_status_code
        or (status_code is null
          and (error_message is null) <> (prev_error_message is null))
        or loop_candidate is distinct from prev_loop_candidate)
    order by captured_ms
  `);

  const chainOf = (
    value: unknown,
  ): Array<{ url: string; status: number }> | null => {
    if (value === null || value === undefined) return null;
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed)
      ? parsed.map((hop) => ({
          url: String((hop as { url?: unknown }).url ?? ""),
          status: Number((hop as { status?: unknown }).status ?? 0),
        }))
      : null;
  };

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    capturedMs: Number(row.captured_ms),
    prevCapturedMs: Number(row.prev_captured_ms),
    statusCode: row.status_code,
    errorMessage: row.error_message,
    prevStatusCode: row.prev_status_code,
    prevErrorMessage: row.prev_error_message,
    loopCandidate: row.loop_candidate,
    prevLoopCandidate: row.prev_loop_candidate,
    redirectChain: chainOf(row.redirect_chain),
  }));
}

/** A word-count drop, and the check where the words came back. */
export type ContentRecoveryRow = {
  pageId: number;
  capturedMs: number;
  /** Words now, at the drop, and before the drop. */
  words: number;
  dropWords: number;
  preDropWords: number;
  dropMs: number;
};

/**
 * Checks where the words of a page returned to `contentRecoveryShare` of what
 * they were before a drop (`contentDropShare` of at least `contentDropMinWords`),
 * the first such check after each drop. The pre-drop value is carried across
 * checks by numbering the stretch that starts at each drop. Main-content words
 * are only compared within one extraction version, the old whole-page count only
 * against itself. The read starts `recoveryLookbackDays` before `since` so a
 * drop before the period is still found, and a drop older than that before its
 * recovery is not.
 */
export async function listContentRecoveries(
  projectId: number,
  since: Date,
): Promise<ContentRecoveryRow[]> {
  const lookback = LIMITS.recoveryLookbackDays;
  const from = new Date(since.getTime() - lookback * 86_400_000);
  const rows = await db.execute<{
    page_id: number;
    captured_ms: number;
    words: number;
    drop_words: number;
    pre_drop: number;
    drop_ms: number;
  }>(sql`
    with valued as (
      select page_id, captured_at, extraction_version,
        case when extraction_version is null then word_count
          else main_word_count end as words
      from page_state_events
      where project_id = ${projectId}
        and captured_at >= ${from.toISOString()}::timestamptz
        and error_message is null
        and status_code between 200 and 299
    ),
    steps as (
      select *, lag(words) over w as prev_words
      from valued
      where words is not null
      window w as (partition by page_id, extraction_version order by captured_at)
    ),
    segments as (
      select *,
        sum(case when prev_words >= ${LIMITS.contentDropMinWords}
          and words <= prev_words * ${1 - LIMITS.contentDropShare}::float8
          then 1 else 0 end)
          over (partition by page_id, extraction_version
            order by captured_at rows unbounded preceding) as seg
      from steps
    ),
    carried as (
      select *,
        first_value(prev_words) over s as pre_drop,
        first_value(words) over s as drop_words,
        first_value(captured_at) over s as drop_at
      from segments
      where seg > 0
      window s as (partition by page_id, extraction_version, seg
        order by captured_at)
    ),
    back as (
      select *,
        min(captured_at) filter (
          where words >= pre_drop * ${LIMITS.contentRecoveryShare}::float8
        ) over (partition by page_id, extraction_version, seg) as first_back
      from carried
    )
    select page_id,
      (extract(epoch from captured_at) * 1000)::float8 as captured_ms,
      words, drop_words, pre_drop,
      (extract(epoch from drop_at) * 1000)::float8 as drop_ms
    from back
    where captured_at = first_back
      and captured_at >= ${since.toISOString()}::timestamptz
      and captured_at - drop_at <= interval '1 day' * ${lookback}
    order by captured_at
  `);

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    capturedMs: Number(row.captured_ms),
    words: Number(row.words),
    dropWords: Number(row.drop_words),
    preDropWords: Number(row.pre_drop),
    dropMs: Number(row.drop_ms),
  }));
}

/**
 * Checks that got a response and whose indexing signals or redirect target
 * differ from the previous such check, oldest first. A failed check carries
 * no signals, so it is left out of the sequence instead of reading as "the
 * signals vanished". Bounded below by `since`, like the status read.
 */
export async function listSignalTransitions(
  projectId: number,
  since: Date,
): Promise<SignalTransitionRow[]> {
  const columns = [
    "title",
    "meta_description",
    "h1_texts",
    "images_missing_alt",
    "word_count",
    "content_hash",
    "main_word_count",
    "content_internal_link_count",
    "frame_hash",
    "frame_internal_link_count",
    "extraction_version",
    "heading_sequence",
    "canonical_header",
    "content_type",
    "html_truncated",
    "content_bytes",
  ] as const;
  const lagged = columns
    .map((name) => `lag(${name}) over w as prev_${name}`)
    .join(",\n        ");

  type Raw = Record<string, unknown>;
  const rows = await db.execute<Raw>(sql`
    select * from (
      select page_id,
        (extract(epoch from captured_at) * 1000)::float8 as captured_ms,
        (extract(epoch from lag(captured_at) over w) * 1000)::float8
          as prev_captured_ms,
        status_code, meta_robots, x_robots_tag, canonical_url, robots_blocked,
        final_url, redirect_count,
        ${sql.raw(columns.join(", "))},
        lag(status_code) over w as prev_status_code,
        lag(meta_robots) over w as prev_meta_robots,
        lag(x_robots_tag) over w as prev_x_robots_tag,
        lag(canonical_url) over w as prev_canonical_url,
        lag(robots_blocked) over w as prev_robots_blocked,
        lag(final_url) over w as prev_final_url,
        lag(redirect_count) over w as prev_redirect_count,
        ${sql.raw(lagged)}
      from page_state_events
      where project_id = ${projectId}
        and captured_at >= ${since.toISOString()}::timestamptz
        and error_message is null
        and status_code is not null
      window w as (partition by page_id order by captured_at)
    ) t
    where prev_captured_ms is not null
      and (meta_robots is distinct from prev_meta_robots
        or x_robots_tag is distinct from prev_x_robots_tag
        or canonical_url is distinct from prev_canonical_url
        or robots_blocked is distinct from prev_robots_blocked
        or final_url is distinct from prev_final_url
        or title is distinct from prev_title
        or (prev_redirect_count <= ${LIMITS.redirectChainOk}
          and redirect_count >= ${LIMITS.redirectChainLong})
        or (meta_description is not null and prev_meta_description is not null
          and meta_description <> prev_meta_description)
        or (h1_texts is not null and prev_h1_texts is not null
          and h1_texts <> prev_h1_texts)
        or (content_hash is not null and prev_content_hash is not null
          and content_hash <> prev_content_hash)
        or (frame_hash is not null and prev_frame_hash is not null
          and frame_hash <> prev_frame_hash)
        or (heading_sequence is not null and prev_heading_sequence is not null
          and heading_sequence <> prev_heading_sequence)
        or (canonical_header is not null and prev_canonical_header is not null
          and canonical_header <> prev_canonical_header)
        or (content_type is not null and prev_content_type is not null
          and content_type <> prev_content_type)
        or (html_truncated is not null and prev_html_truncated is not null
          and html_truncated <> prev_html_truncated)
        or (prev_content_bytes > 0
          and content_bytes >= prev_content_bytes * ${LIMITS.pageGrowthFactor}::float8
          and content_bytes >= ${LIMITS.pageGrowthMinBytes})
        or (images_missing_alt - prev_images_missing_alt
          >= ${LIMITS.imagesMissingAltRise})
        or (prev_main_word_count >= ${LIMITS.contentDropMinWords}
          and main_word_count <= prev_main_word_count * ${1 - LIMITS.contentDropShare}::float8)
        or (prev_word_count >= ${LIMITS.contentDropMinWords}
          and word_count <= prev_word_count * ${1 - LIMITS.contentDropShare}::float8)
        or (prev_content_internal_link_count >= ${LIMITS.linksDropMinLinks}
          and content_internal_link_count
            <= prev_content_internal_link_count * ${1 - LIMITS.linksDropShare}::float8))
    order by captured_ms
  `);

  const num = (value: unknown) =>
    value === null || value === undefined ? null : Number(value);
  const text = (value: unknown) =>
    value === null || value === undefined ? null : String(value);
  const list = (value: unknown): string[] | null => {
    if (value === null || value === undefined) return null;
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed.map(String) : null;
  };
  const reading = (row: Raw, prefix: string): ContentReading => {
    const at = (name: string) => row[`${prefix}${name}`];
    return {
      title: text(at("title")),
      metaDescription: text(at("meta_description")),
      h1Texts: list(at("h1_texts")),
      imagesMissingAlt: num(at("images_missing_alt")),
      wordCount: num(at("word_count")),
      contentHash: text(at("content_hash")),
      mainWordCount: num(at("main_word_count")),
      contentInternalLinkCount: num(at("content_internal_link_count")),
      frameHash: text(at("frame_hash")),
      frameInternalLinkCount: num(at("frame_internal_link_count")),
      extractionVersion: num(at("extraction_version")),
      headingSequence: text(at("heading_sequence")),
      canonicalHeader: text(at("canonical_header")),
      contentType: text(at("content_type")),
      htmlTruncated: (at("html_truncated") as boolean | null) ?? null,
      contentBytes: num(at("content_bytes")),
    };
  };

  return rows.map((row) => {
    const content = reading(row, "");
    const prevContent = reading(row, "prev_");
    return {
      pageId: Number(row.page_id),
      capturedMs: Number(row.captured_ms),
      statusCode: num(row.status_code),
      metaRobots: text(row.meta_robots),
      xRobotsTag: text(row.x_robots_tag),
      canonicalUrl: text(row.canonical_url),
      robotsBlocked: (row.robots_blocked as boolean | null) ?? null,
      finalUrl: text(row.final_url),
      redirectCount: num(row.redirect_count),
      prevStatusCode: num(row.prev_status_code),
      prevMetaRobots: text(row.prev_meta_robots),
      prevXRobotsTag: text(row.prev_x_robots_tag),
      prevCanonicalUrl: text(row.prev_canonical_url),
      prevRobotsBlocked: (row.prev_robots_blocked as boolean | null) ?? null,
      prevFinalUrl: text(row.prev_final_url),
      prevRedirectCount: num(row.prev_redirect_count),
      title: content.title,
      prevTitle: prevContent.title,
      content,
      prevContent,
    };
  });
}

/** Where a page's median response time moved, from the checks that carry one. */
export type ResponseTimeShiftRow = {
  pageId: number;
  capturedMs: number;
  direction: "slower" | "faster";
  /** Median of the last checks, and of the same number before them. */
  recentMs: number;
  beforeMs: number;
};

/**
 * The first check of each stretch in which a page's last `responseWindow`
 * response times have a median at least `responseFactor` times that of the
 * `responseWindow` before them, and at least `responseMinMs` for the slower of
 * the two, in either direction. A stretch lasts as long as the window keeps
 * meeting the test, so a slow page is one row, not one per check.
 */
export async function listResponseTimeShifts(
  projectId: number,
  since: Date,
): Promise<ResponseTimeShiftRow[]> {
  // Window sizes are code constants, written into the frame clauses as is.
  const n = Math.trunc(LIMITS.responseWindow);
  const middle = Math.floor(n / 2);
  const frame = (from: number, to: string) =>
    sql.raw(`rows between ${from} preceding and ${to}`);

  const rows = await db.execute<{
    page_id: number;
    captured_ms: number;
    direction: "slower" | "faster";
    recent_ms: number;
    earlier_ms: number;
  }>(sql`
    with windows as (
      select page_id, captured_at,
        array_agg(response_time_ms) over (
          partition by page_id order by captured_at
          ${frame(n - 1, "current row")}) as recent,
        array_agg(response_time_ms) over (
          partition by page_id order by captured_at
          ${frame(2 * n - 1, `${n} preceding`)}) as earlier,
        count(*) over (
          partition by page_id order by captured_at
          ${frame(2 * n - 1, "current row")}) = ${2 * n} as full_window
      from page_state_events
      where project_id = ${projectId}
        and captured_at >= ${since.toISOString()}::timestamptz
        and error_message is null
        and status_code is not null
        and response_time_ms is not null
    ),
    medians as (
      select page_id, captured_at,
        (select x from unnest(recent) x order by x offset ${middle} limit 1)::float8
          as recent_ms,
        (select x from unnest(earlier) x order by x offset ${middle} limit 1)::float8
          as earlier_ms
      from windows
      where full_window
    ),
    judged as (
      select *,
        case
          when recent_ms >= earlier_ms * ${LIMITS.responseFactor}
            and recent_ms >= ${LIMITS.responseMinMs} then 'slower'
          when earlier_ms >= recent_ms * ${LIMITS.responseFactor}
            and earlier_ms >= ${LIMITS.responseMinMs} then 'faster'
        end as direction
      from medians
    ),
    stretches as (
      select *,
        lag(direction) over (partition by page_id order by captured_at)
          as prev_direction
      from judged
    )
    select page_id,
      (extract(epoch from captured_at) * 1000)::float8 as captured_ms,
      direction, recent_ms, earlier_ms
    from stretches
    where direction is not null and prev_direction is distinct from direction
    order by captured_at
  `);

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    capturedMs: Number(row.captured_ms),
    direction: row.direction,
    recentMs: Number(row.recent_ms),
    beforeMs: Number(row.earlier_ms),
  }));
}

/** Pages checked per hour, the denominator of "on many pages at once". */
export type CheckCountRow = {
  hourMs: number;
  /** Pages with a check that read main content, and a frame. */
  contentPages: number;
  framePages: number;
};

export async function listCheckCounts(
  projectId: number,
  since: Date,
): Promise<CheckCountRow[]> {
  const rows = await db.execute<{
    hour_ms: number;
    content_pages: number;
    frame_pages: number;
  }>(sql`
    select
      (extract(epoch from date_bin('1 hour', captured_at,
        timestamptz '2000-01-01')) * 1000)::float8 as hour_ms,
      count(distinct page_id) filter (where content_hash is not null)
        as content_pages,
      count(distinct page_id) filter (where frame_hash is not null)
        as frame_pages
    from page_state_events
    where project_id = ${projectId}
      and captured_at >= ${since.toISOString()}::timestamptz
      and error_message is null
      and status_code is not null
      and extraction_version is not null
    group by 1
    order by 1
  `);
  return rows.map((row) => ({
    hourMs: Number(row.hour_ms),
    contentPages: Number(row.content_pages),
    framePages: Number(row.frame_pages),
  }));
}

/* ── Recommendations (Maßnahmen) ─────────────────────────────────────────── */

export type RecommendationPageIdentityRow = {
  id: number;
  cuid: string;
  url: string;
  title: string | null;
};

/** The pages of a project with exactly these URLs. */
export async function findIdentitiesByUrls(
  projectId: number,
  urls: string[],
): Promise<RecommendationPageIdentityRow[]> {
  if (urls.length === 0) return [];

  return db
    .select({
      id: pages.id,
      cuid: pages.cuid,
      url: pages.url,
      title: pages.title,
    })
    .from(pages)
    .where(and(eq(pages.projectId, projectId), inArray(pages.url, urls)));
}

export type PageRuleKind = "http-errors" | "noindex" | "canonical-elsewhere";

export type PageRuleFacts = {
  count: number;
  /** Window clicks of the affected pages. */
  clicks: number;
  /** Of the count, answering 4xx and 5xx (only filled for `http-errors`). */
  clientErrors: number;
  serverErrors: number;
  exampleUrl: string | null;
  exampleClicks: number | null;
  /** Every page of the count: most clicks first, then by address. */
  urls: RecommendationRuleUrl[];
};

/** A `pages p` (or `base b`) row as an entry of a rule's URL list. */
const ruleUrlJson = (clicks: SQL, alias: "p" | "b" = "p") => {
  const col = (name: string) => sql.raw(`${alias}.${name}`);
  return sql`jsonb_build_object(
  'url', ${col("url")},
  'statusCode', ${col("status_code")},
  'checkedAt', to_char(${col("last_status_check_at")}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'clicks', ${clicks}
)`;
};

const NOINDEX_PAGE_PREDICATE = () =>
  sql`(p.meta_robots ILIKE '%noindex%' OR p.x_robots_tag ILIKE '%noindex%' OR p.robots_blocked IS TRUE)`;

const CANONICAL_ELSEWHERE_PAGE_PREDICATE = () =>
  sql`(p.canonical_url IS NOT NULL AND rtrim(p.canonical_url, '/') <> rtrim(p.url, '/'))`;

const PAGE_RULE_PREDICATES: Record<PageRuleKind, () => SQL> = {
  "http-errors": () => sql`p.status_code >= 400`,
  noindex: () => sql`${NOINDEX_PAGE_PREDICATE()} AND COALESCE(c.clicks, 0) > 0`,
  "canonical-elsewhere": () =>
    sql`${CANONICAL_ELSEWHERE_PAGE_PREDICATE()} AND COALESCE(c.clicks, 0) > 0`,
};

const emptyPageRuleFacts = (): PageRuleFacts => ({
  count: 0,
  clicks: 0,
  clientErrors: 0,
  serverErrors: 0,
  exampleUrl: null,
  exampleClicks: null,
  urls: [],
});

/** Window clicks per page URL; no rows without Search Console data. */
function windowClicks(
  propertyIds: number[],
  window: { startDate: string; endDate: string } | null,
): SQL {
  return window && propertyIds.length > 0
    ? sql`SELECT page_url, SUM(clicks)::float AS clicks
          FROM gsc_daily_page
          WHERE project_gsc_property_id IN (${sqlList(propertyIds)})
            AND date >= ${window.startDate} AND date <= ${window.endDate}
          GROUP BY page_url`
    : sql`SELECT NULL::text AS page_url, 0::float AS clicks WHERE false`;
}

/** The URLs of the pages `ruleFacts` counts for a rule. */
export async function listUrlsMatchingRule(
  projectId: number,
  propertyIds: number[],
  window: { startDate: string; endDate: string },
  kind: PageRuleKind,
): Promise<string[]> {
  const rows = (await db.execute(sql`
    WITH c AS (${windowClicks(propertyIds, window)})
    SELECT p.url
    FROM pages p
    LEFT JOIN c ON c.page_url = p.url
    WHERE p.project_id = ${projectId} AND ${PAGE_RULE_PREDICATES[kind]()}
  `)) as unknown as { url: string }[];

  return rows.map((row) => row.url);
}

export type RuleFlaggedUrls = {
  noindex: string[];
  canonicalElsewhere: string[];
};

/**
 * Both click-bearing rule URL lists (`noindex` and `canonical-elsewhere`) in
 * one `gsc_daily_page` scan. A page matching both rules is included in both
 * arrays. Short-circuits without querying when Search Console data is absent.
 */
export async function listRuleFlaggedUrls(
  projectId: number,
  propertyIds: number[],
  window: { startDate: string; endDate: string } | null,
): Promise<RuleFlaggedUrls> {
  if (!window || propertyIds.length === 0) {
    return { noindex: [], canonicalElsewhere: [] };
  }

  const rows = (await db.execute(sql`
    WITH c AS (${windowClicks(propertyIds, window)})
    SELECT
      p.url,
      COALESCE(${NOINDEX_PAGE_PREDICATE()}, false) AS "isNoindex",
      COALESCE(${CANONICAL_ELSEWHERE_PAGE_PREDICATE()}, false) AS "isCanonicalElsewhere"
    FROM pages p
    JOIN c ON c.page_url = p.url
    WHERE p.project_id = ${projectId}
      AND c.clicks > 0
      AND (${NOINDEX_PAGE_PREDICATE()} OR ${CANONICAL_ELSEWHERE_PAGE_PREDICATE()})
  `)) as unknown as Array<{
    url: string;
    isNoindex: boolean;
    isCanonicalElsewhere: boolean;
  }>;

  const noindex: string[] = [];
  const canonicalElsewhere: string[] = [];
  for (const row of rows) {
    if (row.isNoindex) noindex.push(row.url);
    if (row.isCanonicalElsewhere) canonicalElsewhere.push(row.url);
  }
  return { noindex, canonicalElsewhere };
}

/**
 * Count, window clicks and the largest example of the pages matching a rule,
 * in one statement. `window` is null without Search Console data: click
 * conditions then match nothing.
 */
export async function ruleFacts(
  projectId: number,
  propertyIds: number[],
  window: { startDate: string; endDate: string } | null,
  kind: PageRuleKind,
): Promise<PageRuleFacts> {
  const clicks =
    window && propertyIds.length > 0 ? sql`COALESCE(c.clicks, 0)` : sql`NULL`;
  const rows = (await db.execute(sql`
    WITH c AS (${windowClicks(propertyIds, window)})
    SELECT
      COUNT(*)::int AS count,
      COALESCE(SUM(c.clicks), 0)::float AS clicks,
      COUNT(*) FILTER (WHERE p.status_code >= 400 AND p.status_code < 500)::int AS "clientErrors",
      COUNT(*) FILTER (WHERE p.status_code >= 500)::int AS "serverErrors",
      (array_agg(p.url ORDER BY c.clicks DESC NULLS LAST, p.url))[1] AS "exampleUrl",
      (array_agg(COALESCE(c.clicks, 0) ORDER BY c.clicks DESC NULLS LAST, p.url))[1]::float AS "exampleClicks",
      COALESCE(jsonb_agg(${ruleUrlJson(clicks)} ORDER BY c.clicks DESC NULLS LAST, p.url), '[]'::jsonb) AS urls
    FROM pages p
    LEFT JOIN c ON c.page_url = p.url
    WHERE p.project_id = ${projectId} AND ${PAGE_RULE_PREDICATES[kind]()}
  `)) as unknown as PageRuleFacts[];

  return rows[0] ?? emptyPageRuleFacts();
}

export type AllPageRuleFacts = Record<PageRuleKind, PageRuleFacts>;

/**
 * All three page-level recommendation rule facts (`http-errors`, `noindex`,
 * `canonical-elsewhere`) in a single `gsc_daily_page` scan. Uses three
 * `UNION ALL` aggregate branches over a shared `base` CTE instead of
 * `CASE ... GROUP BY` because rules are not mutually exclusive (e.g. a 404
 * page with `noindex` and clicks > 0 counts toward both rules).
 */
export async function allRuleFacts(
  projectId: number,
  propertyIds: number[],
  window: { startDate: string; endDate: string } | null,
): Promise<AllPageRuleFacts> {
  const clicks =
    window && propertyIds.length > 0 ? sql`COALESCE(b.clicks, 0)` : sql`NULL`;

  const aggregateBranch = (kind: PageRuleKind, flagColumn: string) => sql`
    SELECT
      ${kind}::text AS kind,
      COUNT(*)::int AS count,
      COALESCE(SUM(b.clicks), 0)::float AS clicks,
      COUNT(*) FILTER (WHERE b.status_code >= 400 AND b.status_code < 500)::int AS "clientErrors",
      COUNT(*) FILTER (WHERE b.status_code >= 500)::int AS "serverErrors",
      (array_agg(b.url ORDER BY b.clicks DESC NULLS LAST, b.url))[1] AS "exampleUrl",
      (array_agg(COALESCE(b.clicks, 0) ORDER BY b.clicks DESC NULLS LAST, b.url))[1]::float AS "exampleClicks",
      COALESCE(jsonb_agg(${ruleUrlJson(clicks, "b")} ORDER BY b.clicks DESC NULLS LAST, b.url), '[]'::jsonb) AS urls
    FROM base b
    WHERE ${sql.raw(`b.${flagColumn}`)}
  `;

  const rows = (await db.execute(sql`
    WITH c AS (${windowClicks(propertyIds, window)}),
    base AS (
      SELECT
        p.url,
        p.status_code,
        p.last_status_check_at,
        c.clicks,
        COALESCE(${PAGE_RULE_PREDICATES["http-errors"]()}, false) AS is_http_errors,
        COALESCE(${PAGE_RULE_PREDICATES.noindex()}, false) AS is_noindex,
        COALESCE(${PAGE_RULE_PREDICATES["canonical-elsewhere"]()}, false) AS is_canonical_elsewhere
      FROM pages p
      LEFT JOIN c ON c.page_url = p.url
      WHERE p.project_id = ${projectId}
        AND (
          (${PAGE_RULE_PREDICATES["http-errors"]()})
          OR (${PAGE_RULE_PREDICATES.noindex()})
          OR (${PAGE_RULE_PREDICATES["canonical-elsewhere"]()})
        )
    )
    ${aggregateBranch("http-errors", "is_http_errors")}
    UNION ALL
    ${aggregateBranch("noindex", "is_noindex")}
    UNION ALL
    ${aggregateBranch("canonical-elsewhere", "is_canonical_elsewhere")}
  `)) as unknown as Array<PageRuleFacts & { kind: PageRuleKind }>;

  const result: AllPageRuleFacts = {
    "http-errors": emptyPageRuleFacts(),
    noindex: emptyPageRuleFacts(),
    "canonical-elsewhere": emptyPageRuleFacts(),
  };

  for (const row of rows) {
    const { kind, ...facts } = row;
    if (kind in result) {
      result[kind] = {
        count: Number(facts.count ?? 0),
        clicks: Number(facts.clicks ?? 0),
        clientErrors: Number(facts.clientErrors ?? 0),
        serverErrors: Number(facts.serverErrors ?? 0),
        exampleUrl: facts.exampleUrl ?? null,
        exampleClicks:
          facts.exampleClicks === null || facts.exampleClicks === undefined
            ? null
            : Number(facts.exampleClicks),
        urls: Array.isArray(facts.urls) ? facts.urls : [],
      };
    }
  }

  return result;
}

/**
 * Pages answering 2xx that no live sitemap lists: the last membership event
 * per sitemap and URL says "added", ignored or removed sitemaps do not count.
 */
export async function countNotInAnySitemap(projectId: number): Promise<{
  count: number;
  exampleUrl: string | null;
  urls: RecommendationRuleUrl[];
}> {
  const since = sitemapMembershipLowerBound();
  const rows = (await db.execute(sql`
    SELECT
      COUNT(*)::int AS count,
      (array_agg(p.url ORDER BY p.url))[1] AS "exampleUrl",
      COALESCE(jsonb_agg(${ruleUrlJson(sql`NULL`)} ORDER BY p.url), '[]'::jsonb) AS urls
    FROM pages p
    WHERE p.project_id = ${projectId}
      AND p.status_code >= 200 AND p.status_code < 300
      AND NOT EXISTS (
        SELECT 1 FROM (
          SELECT DISTINCT ON (e.sitemap_id) e.event
          FROM sitemap_url_membership_events e
          WHERE e.project_id = ${projectId}
            AND e.page_url = p.url
            AND e.captured_at >= ${since.toISOString()}::timestamptz
            AND NOT EXISTS (
              SELECT 1 FROM project_sitemaps s
              WHERE s.project_id = ${projectId}
                AND s.url = e.sitemap_id
                AND s.state <> 'active'
            )
          ORDER BY e.sitemap_id, e.captured_at DESC
        ) live
        WHERE live.event = 'added'
      )
  `)) as unknown as {
    count: number;
    exampleUrl: string | null;
    urls: RecommendationRuleUrl[];
  }[];

  return rows[0] ?? { count: 0, exampleUrl: null, urls: [] };
}

/** The sitemaps that currently list each of the given page URLs. */
export async function findLiveSitemapsByUrls(
  projectId: number,
  pageUrls: string[],
): Promise<Map<string, string[]>> {
  if (pageUrls.length === 0) return new Map();

  const latest = latestActiveSitemapMembershipSubquery(projectId, pageUrls);

  const rows = await db
    .select({
      sitemapId: latest.sitemapId,
      pageUrl: latest.pageUrl,
    })
    .from(latest)
    .where(eq(latest.event, "added"))
    .orderBy(asc(latest.pageUrl), asc(latest.sitemapId))
    .execute();

  const sitemaps = new Map<string, string[]>();
  for (const { pageUrl, sitemapId } of rows) {
    const existing = sitemaps.get(pageUrl);
    if (existing) {
      existing.push(sitemapId);
    } else {
      sitemaps.set(pageUrl, [sitemapId]);
    }
  }
  for (const list of sitemaps.values()) {
    list.sort();
  }

  return sitemaps;
}

/**
 * The URLs of some of a project's pages, by id. An id of another project's
 * page is absent from the result, as one that does not exist.
 */
export async function findUrlsByIds(
  projectId: number,
  pageIds: number[],
): Promise<string[]> {
  if (pageIds.length === 0) return [];
  const rows = await db
    .select({ url: pages.url })
    .from(pages)
    .where(and(eq(pages.projectId, projectId), inArray(pages.id, pageIds)))
    .orderBy(asc(pages.url));
  return rows.map((row) => row.url);
}
