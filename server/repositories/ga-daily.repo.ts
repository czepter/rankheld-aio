import { and, asc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { gaDaily, gaDailyLandingPage } from "#server/db/schema.postgres";
import type { AnalyticsTotals } from "~~/shared/utils/analytics-metrics";

export type GaDailyValues = {
  sessions: number;
  activeUsers: number;
  engagedSessions: number;
  keyEvents: number;
  revenue: number;
};

export type GaDailyUpsertRow = GaDailyValues & { date: string };
export type GaLandingPageUpsertRow = GaDailyUpsertRow & {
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

const sums = {
  sessions: sql<string>`coalesce(sum(${gaDaily.sessions}), 0)`,
  activeUsers: sql<string>`coalesce(sum(${gaDaily.activeUsers}), 0)`,
  engagedSessions: sql<string>`coalesce(sum(${gaDaily.engagedSessions}), 0)`,
  keyEvents: sql<string>`coalesce(sum(${gaDaily.keyEvents}), 0)`,
  revenue: sql<string>`coalesce(sum(${gaDaily.revenue}), 0)`,
};

const landingSums = {
  sessions: sql<string>`coalesce(sum(${gaDailyLandingPage.sessions}), 0)`,
  activeUsers: sql<string>`coalesce(sum(${gaDailyLandingPage.activeUsers}), 0)`,
  engagedSessions: sql<string>`coalesce(sum(${gaDailyLandingPage.engagedSessions}), 0)`,
  keyEvents: sql<string>`coalesce(sum(${gaDailyLandingPage.keyEvents}), 0)`,
  revenue: sql<string>`coalesce(sum(${gaDailyLandingPage.revenue}), 0)`,
};

function toTotals(row: Record<keyof AnalyticsTotals, string | number>) {
  return {
    sessions: Number(row.sessions),
    activeUsers: Number(row.activeUsers),
    engagedSessions: Number(row.engagedSessions),
    keyEvents: Number(row.keyEvents),
    revenue: Number(row.revenue),
  } satisfies AnalyticsTotals;
}

export async function upsertDailyRows(
  projectGaPropertyId: number,
  rows: GaDailyUpsertRow[],
  fetchedAt: Date,
): Promise<void> {
  for (const chunk of chunked(rows)) {
    await db
      .insert(gaDaily)
      .values(chunk.map((row) => ({ ...row, projectGaPropertyId, fetchedAt })))
      .onConflictDoUpdate({
        target: [gaDaily.projectGaPropertyId, gaDaily.date],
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
  projectGaPropertyId: number,
  rows: GaLandingPageUpsertRow[],
  fetchedAt: Date,
): Promise<void> {
  for (const chunk of chunked(rows)) {
    await db
      .insert(gaDailyLandingPage)
      .values(chunk.map((row) => ({ ...row, projectGaPropertyId, fetchedAt })))
      .onConflictDoUpdate({
        target: [
          gaDailyLandingPage.projectGaPropertyId,
          gaDailyLandingPage.date,
          gaDailyLandingPage.host,
          gaDailyLandingPage.landingPath,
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
  projectGaPropertyId: number,
  from: string,
  to: string,
  runAt: Date,
): Promise<void> {
  await db
    .delete(gaDaily)
    .where(
      and(
        eq(gaDaily.projectGaPropertyId, projectGaPropertyId),
        gte(gaDaily.date, from),
        lte(gaDaily.date, to),
        lt(gaDaily.fetchedAt, runAt),
      ),
    )
    .execute();
}

export async function deleteStaleLandingPageRows(
  projectGaPropertyId: number,
  from: string,
  to: string,
  runAt: Date,
): Promise<void> {
  await db
    .delete(gaDailyLandingPage)
    .where(
      and(
        eq(gaDailyLandingPage.projectGaPropertyId, projectGaPropertyId),
        gte(gaDailyLandingPage.date, from),
        lte(gaDailyLandingPage.date, to),
        lt(gaDailyLandingPage.fetchedAt, runAt),
      ),
    )
    .execute();
}

/** First and last stored day of `ga_daily`, or null without data. */
export async function dateBounds(
  projectGaPropertyId: number,
): Promise<{ first: string; last: string } | null> {
  const rows = await db
    .select({
      first: sql<string | null>`min(${gaDaily.date})`,
      last: sql<string | null>`max(${gaDaily.date})`,
    })
    .from(gaDaily)
    .where(eq(gaDaily.projectGaPropertyId, projectGaPropertyId));
  const row = rows[0];
  return row?.first && row.last ? { first: row.first, last: row.last } : null;
}

export async function totalsInRange(
  projectGaPropertyId: number,
  from: string,
  to: string,
): Promise<AnalyticsTotals> {
  const rows = await db
    .select(sums)
    .from(gaDaily)
    .where(
      and(
        eq(gaDaily.projectGaPropertyId, projectGaPropertyId),
        gte(gaDaily.date, from),
        lte(gaDaily.date, to),
      ),
    );
  return toTotals(
    rows[0] ?? {
      sessions: 0,
      activeUsers: 0,
      engagedSessions: 0,
      keyEvents: 0,
      revenue: 0,
    },
  );
}

export async function dailySeries(
  projectGaPropertyId: number,
  from: string,
  to: string,
): Promise<Array<{ date: string } & GaDailyValues>> {
  const rows = await db
    .select({
      date: gaDaily.date,
      sessions: gaDaily.sessions,
      activeUsers: gaDaily.activeUsers,
      engagedSessions: gaDaily.engagedSessions,
      keyEvents: gaDaily.keyEvents,
      revenue: gaDaily.revenue,
    })
    .from(gaDaily)
    .where(
      and(
        eq(gaDaily.projectGaPropertyId, projectGaPropertyId),
        gte(gaDaily.date, from),
        lte(gaDaily.date, to),
      ),
    )
    .orderBy(asc(gaDaily.date));
  return rows.map((row) => ({ ...row, revenue: Number(row.revenue) }));
}

/** Landing page totals of the given pages, for the page detail. */
export async function landingTotalsByPageIds(
  projectGaPropertyId: number,
  pageIds: number[],
  from: string,
  to: string,
): Promise<AnalyticsTotals> {
  if (pageIds.length === 0)
    return toTotals({
      sessions: 0,
      activeUsers: 0,
      engagedSessions: 0,
      keyEvents: 0,
      revenue: 0,
    });
  const rows = await db
    .select(landingSums)
    .from(gaDailyLandingPage)
    .where(
      and(
        eq(gaDailyLandingPage.projectGaPropertyId, projectGaPropertyId),
        inArray(gaDailyLandingPage.pageId, pageIds),
        gte(gaDailyLandingPage.date, from),
        lte(gaDailyLandingPage.date, to),
      ),
    );
  return toTotals(rows[0]!);
}

export type UnmatchedLandingRow = {
  host: string;
  landingPath: string;
  sessions: number;
};

/** Landing pages without a page, most sessions first. */
export async function unmatchedLandingPages(
  projectGaPropertyId: number,
  from: string,
  to: string,
  limit: number,
  offset: number,
): Promise<UnmatchedLandingRow[]> {
  const sessions = sql<string>`sum(${gaDailyLandingPage.sessions})`;
  const rows = await db
    .select({
      host: gaDailyLandingPage.host,
      landingPath: gaDailyLandingPage.landingPath,
      sessions,
    })
    .from(gaDailyLandingPage)
    .where(
      and(
        eq(gaDailyLandingPage.projectGaPropertyId, projectGaPropertyId),
        isNull(gaDailyLandingPage.pageId),
        gte(gaDailyLandingPage.date, from),
        lte(gaDailyLandingPage.date, to),
      ),
    )
    .groupBy(gaDailyLandingPage.host, gaDailyLandingPage.landingPath)
    .orderBy(
      sql`sum(${gaDailyLandingPage.sessions}) desc`,
      asc(gaDailyLandingPage.host),
      asc(gaDailyLandingPage.landingPath),
    )
    .limit(limit)
    .offset(offset);
  return rows.map((row) => ({ ...row, sessions: Number(row.sessions) }));
}

/** How many landing pages and sessions have no page, and all sessions. */
export async function unmatchedSummary(
  projectGaPropertyId: number,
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
      from ga_daily_landing_page
      where project_ga_property_id = ${projectGaPropertyId}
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
  projectGaPropertyId: number,
): Promise<Array<{ host: string; landingPath: string }>> {
  return db
    .selectDistinct({
      host: gaDailyLandingPage.host,
      landingPath: gaDailyLandingPage.landingPath,
    })
    .from(gaDailyLandingPage)
    .where(
      and(
        eq(gaDailyLandingPage.projectGaPropertyId, projectGaPropertyId),
        isNull(gaDailyLandingPage.pageId),
      ),
    );
}

/** Sets `page_id` on the still unmatched rows of the given landing pages. */
export async function assignPageIds(
  projectGaPropertyId: number,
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
      update ga_daily_landing_page as t
      set page_id = v.page_id
      from (values ${values}) as v(host, landing_path, page_id)
      where t.project_ga_property_id = ${projectGaPropertyId}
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
  projectGaPropertyId: number,
  from: string,
  to: string,
  limit: number,
  offset: number,
): Promise<{ rows: LandingPageAggregate[]; total: number }> {
  const where = and(
    eq(gaDailyLandingPage.projectGaPropertyId, projectGaPropertyId),
    gte(gaDailyLandingPage.date, from),
    lte(gaDailyLandingPage.date, to),
  );
  const rows = await db
    .select({
      host: gaDailyLandingPage.host,
      landingPath: gaDailyLandingPage.landingPath,
      pageId: sql<number | null>`max(${gaDailyLandingPage.pageId})`,
      ...landingSums,
    })
    .from(gaDailyLandingPage)
    .where(where)
    .groupBy(gaDailyLandingPage.host, gaDailyLandingPage.landingPath)
    .orderBy(
      sql`sum(${gaDailyLandingPage.sessions}) desc`,
      asc(gaDailyLandingPage.host),
      asc(gaDailyLandingPage.landingPath),
    )
    .limit(limit)
    .offset(offset);

  const totalRows = await db.execute<{ total: string }>(sql`
    select count(*) as total from (
      select 1 from ga_daily_landing_page
      where project_ga_property_id = ${projectGaPropertyId}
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
  engagedSessions: number;
  keyEvents: number;
};

/**
 * Every landing page of a range with its summed sessions, engaged sessions
 * and key events, in ONE grouped query however many pages there are: the
 * input of the search-opportunities job (RANKH-66), which matches the rows to
 * Search Console URLs in memory instead of asking once per page.
 */
export async function landingPathTotalsInRange(
  projectGaPropertyId: number,
  from: string,
  to: string,
): Promise<LandingPathTotals[]> {
  const rows = await db
    .select({
      host: gaDailyLandingPage.host,
      landingPath: gaDailyLandingPage.landingPath,
      sessions: landingSums.sessions,
      engagedSessions: landingSums.engagedSessions,
      keyEvents: landingSums.keyEvents,
    })
    .from(gaDailyLandingPage)
    .where(
      and(
        eq(gaDailyLandingPage.projectGaPropertyId, projectGaPropertyId),
        gte(gaDailyLandingPage.date, from),
        lte(gaDailyLandingPage.date, to),
      ),
    )
    .groupBy(gaDailyLandingPage.host, gaDailyLandingPage.landingPath);

  return rows.map((row) => ({
    host: row.host,
    landingPath: row.landingPath,
    sessions: Number(row.sessions),
    engagedSessions: Number(row.engagedSessions),
    keyEvents: Number(row.keyEvents),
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
  projectGaPropertyId: number,
  from: string,
  to: string,
): Promise<LandingCoverage> {
  const rows = await db
    .select({
      firstDay: sql<string | null>`min(${gaDailyLandingPage.date})`,
      lastDay: sql<string | null>`max(${gaDailyLandingPage.date})`,
      daysWithData: sql<string>`count(distinct ${gaDailyLandingPage.date})`,
    })
    .from(gaDailyLandingPage)
    .where(
      and(
        eq(gaDailyLandingPage.projectGaPropertyId, projectGaPropertyId),
        gte(gaDailyLandingPage.date, from),
        lte(gaDailyLandingPage.date, to),
      ),
    );
  const row = rows[0];
  return {
    firstDay: row?.firstDay ?? null,
    lastDay: row?.lastDay ?? null,
    daysWithData: Number(row?.daysWithData ?? 0),
  };
}
