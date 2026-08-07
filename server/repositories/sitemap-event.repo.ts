import { and, desc, eq, gte, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  sitemapFetchEvents,
  sitemapUrlMembershipEvents,
} from "#server/db/schema.postgres";
import { subtractDaysIso } from "#server/utils/date-window";

/**
 * Lower bound for both methods below. `sitemap_fetch_events` and
 * `sitemap_url_membership_events` are hypertables chunked on `captured_at`
 * in 7-day partitions (see server/db/migrations/postgres/0007_sitemap_events.sql);
 * with no predicate, GET /projects/[cuid]/sitemaps's report service
 * (server/services/sitemaps/report.ts) Append-scanned every 7-day chunk a
 * project has ever accumulated just to reduce to the single latest fetch
 * per sitemap / latest membership state per (sitemap, url) in JS -- the
 * same out-of-memory shape documented elsewhere in this codebase. 90 days
 * matches the bound already used elsewhere in this codebase; sitemap
 * fetches run on a much shorter cadence than that; a sitemap not
 * re-crawled in 90 days is stale enough that dropping it from the report
 * is the correct behavior, not a regression.
 */
const SITEMAP_EVENT_LOOKBACK_DAYS = 90;

function sitemapEventLowerBound(): Date {
  const isoDate = subtractDaysIso(
    new Date().toISOString().slice(0, 10),
    SITEMAP_EVENT_LOOKBACK_DAYS,
  );
  return new Date(`${isoDate}T00:00:00.000Z`);
}

/**
 * New repository (sub-project 5, workers-onto-service-layer): backs
 * server/api/projects/[cuid]/sitemaps.get.ts. Neither `sitemap_fetch_events`
 * nor `sitemap_url_membership_events` had an owning repository before this
 * sub-project.
 */

export type SitemapFetchEventRow = typeof sitemapFetchEvents.$inferSelect;
export type SitemapUrlMembershipEventRow =
  typeof sitemapUrlMembershipEvents.$inferSelect;

/**
 * Every `sitemap_fetch_events` row for a project, newest `capturedAt` first.
 * Moved verbatim from the identical `db.select().from(sitemapFetchEvents)
 * .where(eq(sitemapFetchEvents.projectId, project.id)).orderBy(desc(
 * sitemapFetchEvents.capturedAt))` call.
 */
export async function findFetchEventsByProjectId(
  projectId: number,
): Promise<SitemapFetchEventRow[]> {
  return db
    .select()
    .from(sitemapFetchEvents)
    .where(
      and(
        eq(sitemapFetchEvents.projectId, projectId),
        gte(sitemapFetchEvents.capturedAt, sitemapEventLowerBound()),
      ),
    )
    .orderBy(desc(sitemapFetchEvents.capturedAt))
    .execute();
}

/**
 * `sitemap_url_membership_events` rows for a project restricted to a set of
 * sitemap ids, newest `capturedAt` first. Moved verbatim from the identical
 * `db.select().from(sitemapUrlMembershipEvents).where(and(eq(
 * sitemapUrlMembershipEvents.projectId, project.id), inArray(
 * sitemapUrlMembershipEvents.sitemapId, sitemapIds))).orderBy(desc(
 * sitemapUrlMembershipEvents.capturedAt))` call. Returns `[]` without
 * querying when `sitemapIds` is empty, matching the original's short-circuit
 * (the original never actually calls this with an empty array today, since
 * it's only reached inside the `typedFetchRows.length > 0` branch — this
 * guard just keeps the repository safe on its own terms).
 */
export async function findMembershipEventsByProjectAndSitemapIds(
  projectId: number,
  sitemapIds: string[],
): Promise<SitemapUrlMembershipEventRow[]> {
  if (sitemapIds.length === 0) return [];

  return db
    .select()
    .from(sitemapUrlMembershipEvents)
    .where(
      and(
        eq(sitemapUrlMembershipEvents.projectId, projectId),
        inArray(sitemapUrlMembershipEvents.sitemapId, sitemapIds),
        gte(sitemapUrlMembershipEvents.capturedAt, sitemapEventLowerBound()),
      ),
    )
    .orderBy(desc(sitemapUrlMembershipEvents.capturedAt))
    .execute();
}

/**
 * Reduce membership event rows (any mix of sitemaps/urls) to the set of
 * `(sitemapId, pageUrl)` keys whose most recent event is "added" — i.e.
 * last-event-wins per key, not a blanket "added" filter. Rows must already be
 * ordered newest-`capturedAt`-first; the first row seen per key is kept.
 * Shared by `page.repo.ts` (single-page/batch membership lookups) and
 * `services/sitemaps/write.ts` (diffing a new crawl against prior state).
 */
export function reduceLiveMembership(
  rows: Array<
    Pick<
      SitemapUrlMembershipEventRow,
      "sitemapId" | "pageUrl" | "event" | "capturedAt"
    >
  >,
): Map<string, { sitemapId: string; pageUrl: string; capturedAt: Date }> {
  const latestEventByKey = new Map<
    string,
    { sitemapId: string; pageUrl: string; capturedAt: Date; event: string }
  >();

  for (const row of rows) {
    const key = `${row.sitemapId} ${row.pageUrl}`;
    if (!latestEventByKey.has(key)) {
      latestEventByKey.set(key, {
        sitemapId: row.sitemapId,
        pageUrl: row.pageUrl,
        capturedAt: row.capturedAt,
        event: row.event,
      });
    }
  }

  const live = new Map<
    string,
    { sitemapId: string; pageUrl: string; capturedAt: Date }
  >();
  for (const [key, latest] of latestEventByKey) {
    if (latest.event === "added") {
      live.set(key, {
        sitemapId: latest.sitemapId,
        pageUrl: latest.pageUrl,
        capturedAt: latest.capturedAt,
      });
    }
  }

  return live;
}

/**
 * Record one `sitemap_fetch_events` row for a single sitemap-file crawl
 * attempt. First writer for this table — previously only test factories
 * inserted directly.
 */
export async function insertFetchEvent(row: {
  projectId: number;
  sitemapId: string;
  capturedAt?: Date;
  fetchStatus: string;
  urlCount: number | null;
  newUrls: number | null;
  removedUrls: number | null;
  errorMessage?: string | null;
}): Promise<void> {
  await db.insert(sitemapFetchEvents).values({
    projectId: row.projectId,
    sitemapId: row.sitemapId,
    capturedAt: row.capturedAt ?? new Date(),
    fetchStatus: row.fetchStatus,
    urlCount: row.urlCount,
    newUrls: row.newUrls,
    removedUrls: row.removedUrls,
    errorMessage: row.errorMessage ?? null,
  });
}

/**
 * Record `sitemap_url_membership_events` rows (event: "added" | "removed")
 * for one sitemap-file crawl run. No-op on an empty array. First writer for
 * this table — previously only test factories inserted directly.
 */
export async function insertMembershipEvents(
  rows: Array<{
    projectId: number;
    sitemapId: string;
    pageUrl: string;
    event: "added" | "removed";
    capturedAt?: Date;
  }>,
): Promise<void> {
  if (rows.length === 0) return;

  await db.insert(sitemapUrlMembershipEvents).values(
    rows.map((row) => ({
      projectId: row.projectId,
      sitemapId: row.sitemapId,
      pageUrl: row.pageUrl,
      event: row.event,
      capturedAt: row.capturedAt ?? new Date(),
    })),
  );
}
