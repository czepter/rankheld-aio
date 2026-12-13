import { and, asc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  analyticsDaily,
  analyticsDailyLandingPage,
} from "#server/db/schema.postgres";
import type { AnalyticsTotals } from "~~/shared/utils/analytics-metrics";

export type AnalyticsDailyValues = AnalyticsTotals;

/** A range as summed, with the number of rows the sum covers. */
export type StoredTotals = AnalyticsTotals & { rows: number };

export type AnalyticsDailyUpsertRow = AnalyticsDailyValues & { date: string };
export type AnalyticsLandingPageUpsertRow = AnalyticsDailyUpsertRow & {
  host: string;
  landingPath: string;
  pageId: number | null;
};

const CHUNK = 2000;

function chunked<T>(rows: T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK)
    chunks.push(rows.slice(i, i + CHUNK));
  return chunks;
}

// Sessions and visitors are always stored. The other three are null where the
// source does not measure them, and `sum` keeps a column of nulls null.
const sums = {
  sessions: sql<string>`coalesce(sum(${analyticsDaily.sessions}), 0)`,
  activeUsers: sql<string>`coalesce(sum(${analyticsDaily.activeUsers}), 0)`,
  engagedSessions: sql<string | null>`sum(${analyticsDaily.engagedSessions})`,
  keyEvents: sql<string | null>`sum(${analyticsDaily.keyEvents})`,
  revenue: sql<string | null>`sum(${analyticsDaily.revenue})`,
};

const landingSums = {
  sessions: sql<string>`coalesce(sum(${analyticsDailyLandingPage.sessions}), 0)`,
  activeUsers: sql<string>`coalesce(sum(${analyticsDailyLandingPage.activeUsers}), 0)`,
  engagedSessions: sql<
    string | null
  >`sum(${analyticsDailyLandingPage.engagedSessions})`,
  keyEvents: sql<string | null>`sum(${analyticsDailyLandingPage.keyEvents})`,
  revenue: sql<string | null>`sum(${analyticsDailyLandingPage.revenue})`,
};

const numberOrNull = (value: string | number | null) =>
  value === null ? null : Number(value);

function toTotals(
  row: Record<keyof AnalyticsTotals, string | number | null>,
): AnalyticsTotals {
  return {
    sessions: Number(row.sessions),
    activeUsers: Number(row.activeUsers),
    engagedSessions: numberOrNull(row.engagedSessions),
    keyEvents: numberOrNull(row.keyEvents),
    revenue: numberOrNull(row.revenue),
  };
}

const NO_ROWS = {
  rows: 0,
  sessions: 0,
  activeUsers: 0,
  engagedSessions: null,
  keyEvents: null,
  revenue: null,
};

export async function upsertDailyRows(
  analyticsSourceId: number,
  rows: AnalyticsDailyUpsertRow[],
  fetchedAt: Date,
): Promise<void> {
  for (const chunk of chunked(rows)) {
    await db
      .insert(analyticsDaily)
      .values(chunk.map((row) => ({ ...row, analyticsSourceId, fetchedAt })))
      .onConflictDoUpdate({
        target: [analyticsDaily.analyticsSourceId, analyticsDaily.date],
        set: {
          sessions: sql.raw(`EXCLUDED.sessions`),
          activeUsers: sql.raw(`EXCLUDED.active_users`),
          engagedSessions: sql.raw(`EXCLUDED.engaged_sessions`),
          keyEvents: sql.raw(`EXCLUDED.key_events`),
          revenue: sql.raw(`EXCLUDED.revenue`),
          fetchedAt: sql.raw(`EXCLUDED.fetched_at`),
        },
      })
      .execute();
  }
}

export async function upsertLandingPageRows(
  analyticsSourceId: number,
  rows: AnalyticsLandingPageUpsertRow[],
  fetchedAt: Date,
): Promise<void> {
  for (const chunk of chunked(rows)) {
    await db
      .insert(analyticsDailyLandingPage)
      .values(chunk.map((row) => ({ ...row, analyticsSourceId, fetchedAt })))
      .onConflictDoUpdate({
        target: [
          analyticsDailyLandingPage.analyticsSourceId,
          analyticsDailyLandingPage.date,
          analyticsDailyLandingPage.host,
          analyticsDailyLandingPage.landingPath,
        ],
        set: {
          pageId: sql.raw(`EXCLUDED.page_id`),
          sessions: sql.raw(`EXCLUDED.sessions`),
          activeUsers: sql.raw(`EXCLUDED.active_users`),
          engagedSessions: sql.raw(`EXCLUDED.engaged_sessions`),
          keyEvents: sql.raw(`EXCLUDED.key_events`),
          revenue: sql.raw(`EXCLUDED.revenue`),
          fetchedAt: sql.raw(`EXCLUDED.fetched_at`),
        },
      })
      .execute();
  }
}

/**
 * Rows of a refetched window that the fresh response no longer contains (a
 * landing page whose row was withheld since): every row the run touched has
 * `fetched_at = runAt`, so what is older is stale.
 */
export async function deleteStaleDailyRows(
  analyticsSourceId: number,
  from: string,
  to: string,
  runAt: Date,
): Promise<void> {
  await db
    .delete(analyticsDaily)
    .where(
      and(
        eq(analyticsDaily.analyticsSourceId, analyticsSourceId),
        gte(analyticsDaily.date, from),
        lte(analyticsDaily.date, to),
        lt(analyticsDaily.fetchedAt, runAt),
      ),
    )
    .execute();
}

export async function deleteStaleLandingPageRows(
  analyticsSourceId: number,
  from: string,
  to: string,
  runAt: Date,
): Promise<void> {
  await db
    .delete(analyticsDailyLandingPage)
    .where(
      and(
        eq(analyticsDailyLandingPage.analyticsSourceId, analyticsSourceId),
        gte(analyticsDailyLandingPage.date, from),
        lte(analyticsDailyLandingPage.date, to),
        lt(analyticsDailyLandingPage.fetchedAt, runAt),
      ),
    )
    .execute();
}

/** Removes both levels from `from` on, ahead of fetching those days anew. */
export async function deleteRowsFrom(
  analyticsSourceId: number,
  from: string,
): Promise<void> {
  await db
    .delete(analyticsDaily)
    .where(
      and(
        eq(analyticsDaily.analyticsSourceId, analyticsSourceId),
        gte(analyticsDaily.date, from),
      ),
    )
    .execute();
  await db
    .delete(analyticsDailyLandingPage)
    .where(
      and(
        eq(analyticsDailyLandingPage.analyticsSourceId, analyticsSourceId),
        gte(analyticsDailyLandingPage.date, from),
      ),
    )
    .execute();
}

/** First and last stored day of `analytics_daily`, or null without data. */
export async function dateBounds(
  analyticsSourceId: number,
): Promise<{ first: string; last: string } | null> {
  const rows = await db
    .select({
      first: sql<string | null>`min(${analyticsDaily.date})`,
      last: sql<string | null>`max(${analyticsDaily.date})`,
    })
    .from(analyticsDaily)
    .where(eq(analyticsDaily.analyticsSourceId, analyticsSourceId));
  const row = rows[0];
  return row?.first && row.last ? { first: row.first, last: row.last } : null;
}

export async function totalsInRange(
  analyticsSourceId: number,
  from: string,
  to: string,
): Promise<StoredTotals> {
  const rows = await db
    .select({ rows: sql<number>`count(*)::int`, ...sums })
    .from(analyticsDaily)
    .where(
      and(
        eq(analyticsDaily.analyticsSourceId, analyticsSourceId),
        gte(analyticsDaily.date, from),
        lte(analyticsDaily.date, to),
      ),
    );
  const row = rows[0];
  return row ? { rows: row.rows, ...toTotals(row) } : NO_ROWS;
}

export async function dailySeries(
  analyticsSourceId: number,
  from: string,
  to: string,
): Promise<Array<{ date: string } & AnalyticsDailyValues>> {
  const rows = await db
    .select({
      date: analyticsDaily.date,
      sessions: analyticsDaily.sessions,
      activeUsers: analyticsDaily.activeUsers,
      engagedSessions: analyticsDaily.engagedSessions,
      keyEvents: analyticsDaily.keyEvents,
      revenue: analyticsDaily.revenue,
    })
    .from(analyticsDaily)
    .where(
      and(
        eq(analyticsDaily.analyticsSourceId, analyticsSourceId),
        gte(analyticsDaily.date, from),
        lte(analyticsDaily.date, to),
      ),
    )
    .orderBy(asc(analyticsDaily.date));
  return rows.map((row) => ({ ...row, revenue: numberOrNull(row.revenue) }));
}

/** Landing page totals of the given pages, for the page detail. */
export async function landingTotalsByPageIds(
  analyticsSourceId: number,
  pageIds: number[],
  from: string,
  to: string,
): Promise<StoredTotals> {
  if (pageIds.length === 0) return NO_ROWS;
  const rows = await db
    .select({ rows: sql<number>`count(*)::int`, ...landingSums })
    .from(analyticsDailyLandingPage)
    .where(
      and(
        eq(analyticsDailyLandingPage.analyticsSourceId, analyticsSourceId),
        inArray(analyticsDailyLandingPage.pageId, pageIds),
        gte(analyticsDailyLandingPage.date, from),
        lte(analyticsDailyLandingPage.date, to),
      ),
    );
  const row = rows[0];
  return row ? { rows: row.rows, ...toTotals(row) } : NO_ROWS;
}

export type UnmatchedLandingRow = {
  host: string;
  landingPath: string;
  sessions: number;
};

/** Landing pages without a page, most sessions first. */
export async function unmatchedLandingPages(
  analyticsSourceId: number,
  from: string,
  to: string,
  limit: number,
  offset: number,
): Promise<UnmatchedLandingRow[]> {
  const sessions = sql<string>`sum(${analyticsDailyLandingPage.sessions})`;
  const rows = await db
    .select({
      host: analyticsDailyLandingPage.host,
      landingPath: analyticsDailyLandingPage.landingPath,
      sessions,
    })
    .from(analyticsDailyLandingPage)
    .where(
      and(
        eq(analyticsDailyLandingPage.analyticsSourceId, analyticsSourceId),
        isNull(analyticsDailyLandingPage.pageId),
        gte(analyticsDailyLandingPage.date, from),
        lte(analyticsDailyLandingPage.date, to),
      ),
    )
    .groupBy(
      analyticsDailyLandingPage.host,
      analyticsDailyLandingPage.landingPath,
    )
    .orderBy(
      sql`sum(${analyticsDailyLandingPage.sessions}) desc`,
      asc(analyticsDailyLandingPage.host),
      asc(analyticsDailyLandingPage.landingPath),
    )
    .limit(limit)
    .offset(offset);
  return rows.map((row) => ({ ...row, sessions: Number(row.sessions) }));
}

/** How many landing pages and sessions have no page, and all sessions. */
export async function unmatchedSummary(
  analyticsSourceId: number,
  from: string,
  to: string,
): Promise<{ count: number; sessions: number; totalSessions: number }> {
  const rows = await db.execute<{
    count: string;
    sessions: string;
    total_sessions: string;
  }>(sql`
    select
      count(*) filter (where unmatched) as count,
      coalesce(sum(sessions) filter (where unmatched), 0) as sessions,
      coalesce(sum(sessions), 0) as total_sessions
    from (
      select
        bool_and(page_id is null) as unmatched,
        sum(sessions) as sessions
      from analytics_daily_landing_page
      where project_analytics_source_id = ${analyticsSourceId}
        and date >= ${from} and date <= ${to}
      group by host, landing_path
    ) landing
  `);
  const row = rows[0];
  return {
    count: Number(row?.count ?? 0),
    sessions: Number(row?.sessions ?? 0),
    totalSessions: Number(row?.total_sessions ?? 0),
  };
}

/** Distinct landing pages that have no page yet. */
export async function distinctUnmatchedLandings(
  analyticsSourceId: number,
): Promise<Array<{ host: string; landingPath: string }>> {
  return db
    .selectDistinct({
      host: analyticsDailyLandingPage.host,
      landingPath: analyticsDailyLandingPage.landingPath,
    })
    .from(analyticsDailyLandingPage)
    .where(
      and(
        eq(analyticsDailyLandingPage.analyticsSourceId, analyticsSourceId),
        isNull(analyticsDailyLandingPage.pageId),
      ),
    );
}

/** Sets `page_id` on the still unmatched rows of the given landing pages. */
export async function assignPageIds(
  analyticsSourceId: number,
  assignments: Array<{ host: string; landingPath: string; pageId: number }>,
): Promise<void> {
  for (const chunk of chunked(assignments)) {
    const values = sql.join(
      chunk.map(
        (a) =>
          sql`(${a.host}::text, ${a.landingPath}::text, ${a.pageId}::integer)`,
      ),
      sql`, `,
    );
    await db.execute(sql`
      update analytics_daily_landing_page as t
      set page_id = v.page_id
      from (values ${values}) as v(host, landing_path, page_id)
      where t.project_analytics_source_id = ${analyticsSourceId}
        and t.host = v.host
        and t.landing_path = v.landing_path
        and t.page_id is null
    `);
  }
}

export type LandingPageAggregate = {
  host: string;
  landingPath: string;
  pageId: number | null;
} & AnalyticsTotals;

/** Landing pages of a range with their summed numbers, most sessions first. */
export async function landingPageAggregates(
  analyticsSourceId: number,
  from: string,
  to: string,
  limit: number,
  offset: number,
): Promise<{ rows: LandingPageAggregate[]; total: number }> {
  const where = and(
    eq(analyticsDailyLandingPage.analyticsSourceId, analyticsSourceId),
    gte(analyticsDailyLandingPage.date, from),
    lte(analyticsDailyLandingPage.date, to),
  );
  const rows = await db
    .select({
      host: analyticsDailyLandingPage.host,
      landingPath: analyticsDailyLandingPage.landingPath,
      pageId: sql<number | null>`max(${analyticsDailyLandingPage.pageId})`,
      ...landingSums,
    })
    .from(analyticsDailyLandingPage)
    .where(where)
    .groupBy(
      analyticsDailyLandingPage.host,
      analyticsDailyLandingPage.landingPath,
    )
    .orderBy(
      sql`sum(${analyticsDailyLandingPage.sessions}) desc`,
      asc(analyticsDailyLandingPage.host),
      asc(analyticsDailyLandingPage.landingPath),
    )
    .limit(limit)
    .offset(offset);

  const totalRows = await db.execute<{ total: string }>(sql`
    select count(*) as total from (
      select 1 from analytics_daily_landing_page
      where project_analytics_source_id = ${analyticsSourceId}
        and date >= ${from} and date <= ${to}
      group by host, landing_path
    ) t
  `);

  return {
    rows: rows.map((row) => ({
      host: row.host,
      landingPath: row.landingPath,
      pageId: row.pageId === null ? null : Number(row.pageId),
      ...toTotals(row),
    })),
    total: Number(totalRows[0]?.total ?? 0),
  };
}

export type LandingPathTotals = {
  host: string;
  landingPath: string;
  sessions: number;
  engagedSessions: number | null;
  keyEvents: number | null;
};

/**
 * Every landing page of a range with its summed sessions, engaged sessions
 * and key events, in ONE grouped query however many pages there are: the
 * input of the search-opportunities job (RANKH-66), which matches the rows to
 * Search Console URLs in memory instead of asking once per page.
 */
export async function landingPathTotalsInRange(
  analyticsSourceId: number,
  from: string,
  to: string,
): Promise<LandingPathTotals[]> {
  const rows = await db
    .select({
      host: analyticsDailyLandingPage.host,
      landingPath: analyticsDailyLandingPage.landingPath,
      sessions: landingSums.sessions,
      engagedSessions: landingSums.engagedSessions,
      keyEvents: landingSums.keyEvents,
    })
    .from(analyticsDailyLandingPage)
    .where(
      and(
        eq(analyticsDailyLandingPage.analyticsSourceId, analyticsSourceId),
        gte(analyticsDailyLandingPage.date, from),
        lte(analyticsDailyLandingPage.date, to),
      ),
    )
    .groupBy(
      analyticsDailyLandingPage.host,
      analyticsDailyLandingPage.landingPath,
    );

  return rows.map((row) => ({
    host: row.host,
    landingPath: row.landingPath,
    sessions: Number(row.sessions),
    engagedSessions: numberOrNull(row.engagedSessions),
    keyEvents: numberOrNull(row.keyEvents),
  }));
}

export type LandingCoverage = {
  firstDay: string | null;
  lastDay: string | null;
  /** Distinct days of the range that have at least one landing-page row. */
  daysWithData: number;
};

/** Which days of a range the landing-page archive actually covers. */
export async function landingCoverageInRange(
  analyticsSourceId: number,
  from: string,
  to: string,
): Promise<LandingCoverage> {
  const rows = await db
    .select({
      firstDay: sql<string | null>`min(${analyticsDailyLandingPage.date})`,
      lastDay: sql<string | null>`max(${analyticsDailyLandingPage.date})`,
      daysWithData: sql<string>`count(distinct ${analyticsDailyLandingPage.date})`,
    })
    .from(analyticsDailyLandingPage)
    .where(
      and(
        eq(analyticsDailyLandingPage.analyticsSourceId, analyticsSourceId),
        gte(analyticsDailyLandingPage.date, from),
        lte(analyticsDailyLandingPage.date, to),
      ),
    );
  const row = rows[0];
  return {
    firstDay: row?.firstDay ?? null,
    lastDay: row?.lastDay ?? null,
    daysWithData: Number(row?.daysWithData ?? 0),
  };
}
