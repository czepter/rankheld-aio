import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";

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

export type LiveSitemapMembershipRow = {
  sitemapId: string;
  pageUrl: string;
  capturedAt: Date;
};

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
 * The newest `sitemap_fetch_events` row per `sitemap_id` for a project within
 * `since` (defaulting to the 90-day lookback window). Uses `DISTINCT ON
 * (sitemap_id)` ordered by `sitemap_id, captured_at DESC` so Postgres can walk
 * `sitemap_fetch_events_project_sitemap_idx (project_id, sitemap_id,
 * captured_at DESC)` and transfer 1 row per sitemap instead of the full fetch
 * history.
 */
export async function findLatestFetchEventsByProjectId(
  projectId: number,
  since: Date = sitemapEventLowerBound(),
): Promise<SitemapFetchEventRow[]> {
  return db
    .selectDistinctOn([sitemapFetchEvents.sitemapId])
    .from(sitemapFetchEvents)
    .where(
      and(
        eq(sitemapFetchEvents.projectId, projectId),
        gte(sitemapFetchEvents.capturedAt, since),
      ),
    )
    .orderBy(sitemapFetchEvents.sitemapId, desc(sitemapFetchEvents.capturedAt))
    .execute();
}

/**
 * Distinct `sitemap_id` values that had at least one `"ok"` fetch within
 * `since` (defaulting to the 90-day lookback window). Used by IndexNow live
 * URL resolution so a sitemap whose newest fetch failed still stays included
 * as long as it had an `"ok"` fetch in the window.
 */
export async function findDistinctOkSitemapIdsByProjectId(
  projectId: number,
  since: Date = sitemapEventLowerBound(),
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ sitemapId: sitemapFetchEvents.sitemapId })
    .from(sitemapFetchEvents)
    .where(
      and(
        eq(sitemapFetchEvents.projectId, projectId),
        eq(sitemapFetchEvents.fetchStatus, "ok"),
        gte(sitemapFetchEvents.capturedAt, since),
      ),
    )
    .execute();

  return rows.map((row) => row.sitemapId);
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
 * Per-sitemap count of URLs whose newest membership event within `since` is
 * `"added"`. Pushes the `DISTINCT ON (sitemap_id, page_url)` reduction and
 * `GROUP BY sitemap_id` aggregation into Postgres so callers like the sitemaps
 * report receive 1 row per sitemap instead of streaming 90 days of membership
 * events into Node.
 */
export async function countLiveUrlsBySitemapIds(
  projectId: number,
  sitemapIds: string[],
  since: Date = sitemapEventLowerBound(),
): Promise<Map<string, number>> {
  if (sitemapIds.length === 0) return new Map();

  const latest = db
    .selectDistinctOn(
      [
        sitemapUrlMembershipEvents.sitemapId,
        sitemapUrlMembershipEvents.pageUrl,
      ],
      {
        sitemapId: sitemapUrlMembershipEvents.sitemapId,
        event: sitemapUrlMembershipEvents.event,
      },
    )
    .from(sitemapUrlMembershipEvents)
    .where(
      and(
        eq(sitemapUrlMembershipEvents.projectId, projectId),
        inArray(sitemapUrlMembershipEvents.sitemapId, sitemapIds),
        gte(sitemapUrlMembershipEvents.capturedAt, since),
      ),
    )
    .orderBy(
      sitemapUrlMembershipEvents.sitemapId,
      sitemapUrlMembershipEvents.pageUrl,
      desc(sitemapUrlMembershipEvents.capturedAt),
    )
    .as("latest");

  const rows = await db
    .select({
      sitemapId: latest.sitemapId,
      liveCount: sql<number>`count(*)::int`,
    })
    .from(latest)
    .where(eq(latest.event, "added"))
    .groupBy(latest.sitemapId)
    .execute();

  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.sitemapId, Number(row.liveCount));
  }
  return counts;
}

/**
 * Live `(sitemapId, pageUrl)` membership rows for a project restricted to a
 * set of sitemap ids: the newest event per `(sitemap_id, page_url)` within
 * `since` (defaulting to 90 days) filtered to `event = 'added'` in SQL.
 * Replaces streaming 90 days of append-only membership history into Node and
 * reducing via `reduceLiveMembership`.
 */
export async function findLiveMembershipByProjectAndSitemapIds(
  projectId: number,
  sitemapIds: string[],
  since: Date = sitemapEventLowerBound(),
): Promise<LiveSitemapMembershipRow[]> {
  if (sitemapIds.length === 0) return [];

  const latest = db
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
        inArray(sitemapUrlMembershipEvents.sitemapId, sitemapIds),
        gte(sitemapUrlMembershipEvents.capturedAt, since),
      ),
    )
    .orderBy(
      sitemapUrlMembershipEvents.sitemapId,
      sitemapUrlMembershipEvents.pageUrl,
      desc(sitemapUrlMembershipEvents.capturedAt),
    )
    .as("latest");

  return db
    .select({
      sitemapId: latest.sitemapId,
      pageUrl: latest.pageUrl,
      capturedAt: latest.capturedAt,
    })
    .from(latest)
    .where(eq(latest.event, "added"))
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

/* ── OnPage events ─────────────────────────────────────────────────────── */

export type SitemapFetchSinceRow = {
  sitemapId: string;
  capturedMs: number;
  fetchStatus: string;
  urlCount: number | null;
  newUrls: number | null;
  removedUrls: number | null;
  errorMessage: string | null;
};

/**
 * Fetch events of a project captured at or after `since`, oldest first. The
 * caller passes its own bound (the period it shows plus a lead-in), so the
 * read never reaches past it.
 */
export async function listFetchEventsSince(
  projectId: number,
  since: Date,
): Promise<SitemapFetchSinceRow[]> {
  const rows = await db
    .select()
    .from(sitemapFetchEvents)
    .where(
      and(
        eq(sitemapFetchEvents.projectId, projectId),
        gte(sitemapFetchEvents.capturedAt, since),
      ),
    )
    .orderBy(asc(sitemapFetchEvents.capturedAt))
    .execute();

  return rows.map((row) => ({
    sitemapId: row.sitemapId,
    capturedMs: row.capturedAt.getTime(),
    fetchStatus: row.fetchStatus,
    urlCount: row.urlCount,
    newUrls: row.newUrls,
    removedUrls: row.removedUrls,
    errorMessage: row.errorMessage,
  }));
}

/** The rows of one crawl are written a moment after its fetch event. */
export type CrawlWindow = { fromMs: number; toMs: number };

export type ListMembershipChangesOptions = {
  includeAdded?: boolean;
  includeRemoved?: boolean;
};

/**
 * The URLs one crawl added and removed. Every crawl writes an "added" row for
 * each URL it sees, so an addition is a URL that is in this crawl's batch and
 * not in the previous crawl's. Both batches are read through narrow time
 * windows around their fetch events, never through the history. At most
 * `limit` URLs per side come back. Callers that already know a side's count is
 * zero can pass `includeAdded: false` or `includeRemoved: false` to skip that
 * hypertable query completely.
 */
export async function listMembershipChangesForCrawl(
  projectId: number,
  sitemapId: string,
  crawl: CrawlWindow,
  previous: CrawlWindow | null,
  limit: number,
  options: ListMembershipChangesOptions = {},
): Promise<{ added: string[]; removed: string[] }> {
  const includeAdded = options.includeAdded ?? true;
  const includeRemoved = options.includeRemoved ?? true;

  if (!includeAdded && !includeRemoved) {
    return { added: [], removed: [] };
  }

  const iso = (ms: number) => new Date(ms).toISOString();

  const removed = includeRemoved
    ? await db
        .select({ pageUrl: sitemapUrlMembershipEvents.pageUrl })
        .from(sitemapUrlMembershipEvents)
        .where(
          and(
            eq(sitemapUrlMembershipEvents.projectId, projectId),
            eq(sitemapUrlMembershipEvents.sitemapId, sitemapId),
            eq(sitemapUrlMembershipEvents.event, "removed"),
            gte(sitemapUrlMembershipEvents.capturedAt, new Date(crawl.fromMs)),
            sql`${sitemapUrlMembershipEvents.capturedAt} < ${iso(crawl.toMs)}::timestamptz`,
          ),
        )
        .orderBy(asc(sitemapUrlMembershipEvents.pageUrl))
        .limit(limit)
        .execute()
    : [];

  if (!includeAdded) {
    return {
      added: [],
      removed: removed.map((row) => row.pageUrl),
    };
  }

  const alreadyThere = previous
    ? sql`and not exists (
        select 1 from sitemap_url_membership_events p
        where p.project_id = ${projectId}
          and p.sitemap_id = ${sitemapId}
          and p.event = 'added'
          and p.page_url = m.page_url
          and p.captured_at >= ${iso(previous.fromMs)}::timestamptz
          and p.captured_at < ${iso(previous.toMs)}::timestamptz
      )`
    : sql``;

  const added = await db.execute<{ page_url: string }>(sql`
    select distinct m.page_url
    from sitemap_url_membership_events m
    where m.project_id = ${projectId}
      and m.sitemap_id = ${sitemapId}
      and m.event = 'added'
      and m.captured_at >= ${iso(crawl.fromMs)}::timestamptz
      and m.captured_at < ${iso(crawl.toMs)}::timestamptz
      ${alreadyThere}
    order by m.page_url
    limit ${limit}
  `);

  return {
    added: added.map((row) => row.page_url),
    removed: removed.map((row) => row.pageUrl),
  };
}

/**
 * Of `urls`, those a sitemap still lists: the newest membership event of the
 * URL in some sitemap is "added". Reads from `since`, which the caller keeps
 * to the crawls it looks at.
 */
export async function listUrlsStillInSitemaps(
  projectId: number,
  urls: readonly string[],
  since: Date,
): Promise<Set<string>> {
  if (urls.length === 0) return new Set();
  const rows = await db.execute<{ page_url: string }>(sql`
    select distinct page_url from (
      select distinct on (sitemap_id, page_url) page_url, event
      from sitemap_url_membership_events
      where project_id = ${projectId}
        and captured_at >= ${since.toISOString()}::timestamptz
        and page_url in (${sql.join(
          urls.map((url) => sql`${url}`),
          sql`, `,
        )})
      order by sitemap_id, page_url, captured_at desc
    ) latest
    where event = 'added'
  `);
  return new Set(rows.map((row) => row.page_url));
}
