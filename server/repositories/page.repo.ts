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
} from "drizzle-orm";

import { db } from "#server/db";
import {
  pageStateEvents,
  pages,
  projectSitemaps,
  projects,
  sitemapUrlMembershipEvents,
} from "#server/db/schema.postgres";
import { reduceLiveMembership } from "#server/repositories/sitemap-event.repo";
import { subtractDaysIso } from "#server/utils/date-window";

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

  const rows = await db
    .select({
      sitemapId: sitemapUrlMembershipEvents.sitemapId,
      pageUrl: sitemapUrlMembershipEvents.pageUrl,
      event: sitemapUrlMembershipEvents.event,
      capturedAt: sitemapUrlMembershipEvents.capturedAt,
    })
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
    .orderBy(desc(sitemapUrlMembershipEvents.capturedAt))
    .execute();

  const live = [...reduceLiveMembership(rows).values()].sort(
    (a, b) => b.capturedAt.getTime() - a.capturedAt.getTime(),
  );

  return live[0]
    ? { sitemapId: live[0].sitemapId, capturedAt: live[0].capturedAt }
    : undefined;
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

  const rows = await db
    .select({
      sitemapId: sitemapUrlMembershipEvents.sitemapId,
      pageUrl: sitemapUrlMembershipEvents.pageUrl,
      event: sitemapUrlMembershipEvents.event,
      capturedAt: sitemapUrlMembershipEvents.capturedAt,
    })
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
    .orderBy(desc(sitemapUrlMembershipEvents.capturedAt))
    .execute();

  const urls = new Set<string>();
  for (const { pageUrl } of reduceLiveMembership(rows).values()) {
    urls.add(pageUrl);
  }

  return urls;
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
  }>(sql`
    select page_id, captured_ms, prev_captured_ms, status_code, error_message,
      prev_status_code, prev_error_message
    from (
      select page_id,
        (extract(epoch from captured_at) * 1000)::float8 as captured_ms,
        (extract(epoch from lag(captured_at) over w) * 1000)::float8
          as prev_captured_ms,
        status_code, error_message,
        lag(status_code) over w as prev_status_code,
        lag(error_message) over w as prev_error_message
      from page_state_events
      where project_id = ${projectId}
        and captured_at >= ${since.toISOString()}::timestamptz
      window w as (partition by page_id order by captured_at)
    ) t
    where prev_captured_ms is not null
      and (status_code is distinct from prev_status_code
        or (status_code is null
          and (error_message is null) <> (prev_error_message is null)))
    order by captured_ms
  `);

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    capturedMs: Number(row.captured_ms),
    prevCapturedMs: Number(row.prev_captured_ms),
    statusCode: row.status_code,
    errorMessage: row.error_message,
    prevStatusCode: row.prev_status_code,
    prevErrorMessage: row.prev_error_message,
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
  const rows = await db.execute<{
    page_id: number;
    captured_ms: number;
    status_code: number | null;
    meta_robots: string | null;
    x_robots_tag: string | null;
    canonical_url: string | null;
    robots_blocked: boolean | null;
    final_url: string | null;
    redirect_count: number | null;
    prev_status_code: number | null;
    prev_meta_robots: string | null;
    prev_x_robots_tag: string | null;
    prev_canonical_url: string | null;
    prev_robots_blocked: boolean | null;
    prev_final_url: string | null;
    prev_redirect_count: number | null;
    title: string | null;
    prev_title: string | null;
  }>(sql`
    select * from (
      select page_id,
        (extract(epoch from captured_at) * 1000)::float8 as captured_ms,
        (extract(epoch from lag(captured_at) over w) * 1000)::float8
          as prev_captured_ms,
        status_code, meta_robots, x_robots_tag, canonical_url, robots_blocked,
        final_url, redirect_count, title,
        lag(status_code) over w as prev_status_code,
        lag(meta_robots) over w as prev_meta_robots,
        lag(x_robots_tag) over w as prev_x_robots_tag,
        lag(canonical_url) over w as prev_canonical_url,
        lag(robots_blocked) over w as prev_robots_blocked,
        lag(final_url) over w as prev_final_url,
        lag(redirect_count) over w as prev_redirect_count,
        lag(title) over w as prev_title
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
        or title is distinct from prev_title)
    order by captured_ms
  `);

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    capturedMs: Number(row.captured_ms),
    statusCode: row.status_code,
    metaRobots: row.meta_robots,
    xRobotsTag: row.x_robots_tag,
    canonicalUrl: row.canonical_url,
    robotsBlocked: row.robots_blocked,
    finalUrl: row.final_url,
    redirectCount: row.redirect_count,
    prevStatusCode: row.prev_status_code,
    prevMetaRobots: row.prev_meta_robots,
    prevXRobotsTag: row.prev_x_robots_tag,
    prevCanonicalUrl: row.prev_canonical_url,
    prevRobotsBlocked: row.prev_robots_blocked,
    prevFinalUrl: row.prev_final_url,
    prevRedirectCount: row.prev_redirect_count,
    title: row.title,
    prevTitle: row.prev_title,
  }));
}
