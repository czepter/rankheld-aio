import { and, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  pageStateEvents,
  pages,
  sitemapUrlMembershipEvents,
} from "#server/db/schema.postgres";

export type PageRow = typeof pages.$inferSelect;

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

/**
 * Most recent "added" sitemap-membership event across any of a page's
 * equivalent URLs — consumed by
 * server/api/projects/[cuid]/pages/[slug].get.ts to resolve `discoveredVia`.
 * Returns `undefined` without querying when `pageUrls` is empty.
 */
export async function findLatestSitemapMembership(
  projectId: number,
  pageUrls: string[],
): Promise<SitemapMembershipRow | undefined> {
  if (pageUrls.length === 0) return undefined;

  const [row] = await db
    .select({
      sitemapId: sitemapUrlMembershipEvents.sitemapId,
      capturedAt: sitemapUrlMembershipEvents.capturedAt,
    })
    .from(sitemapUrlMembershipEvents)
    .where(
      and(
        eq(sitemapUrlMembershipEvents.projectId, projectId),
        inArray(sitemapUrlMembershipEvents.pageUrl, pageUrls),
        eq(sitemapUrlMembershipEvents.event, "added"),
      ),
    )
    .orderBy(desc(sitemapUrlMembershipEvents.capturedAt))
    .limit(1)
    .execute();

  return row;
}

export type PageStatusEventRow = {
  capturedAt: Date;
  statusCode: number | null;
  redirectChain: unknown;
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
  return db
    .select({
      capturedAt: pageStateEvents.capturedAt,
      statusCode: pageStateEvents.statusCode,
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
}
