import { db } from "#server/db";
import {
  projects,
  pages as projectPages,
  gscDaily,
  gscDailyQuery,
  gscDailyPage,
  gscDailyCountry,
  gscDailyQueryCountry,
  gscDailyPageCountry,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { eq, and, desc, gte, inArray, sql } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { ProjectPageIdentity } from "#server/utils/project-pages";

type TopQuery = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

type TopPage = {
  pageId?: unknown;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

type TrendPoint = {
  date: string;
  clicks: number;
};

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });
  const filters = getProjectPerformanceRequestFilters(event);

  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user!.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) throw createError({ statusCode: 404 });
  const project = projectRows[0];

  // Get property IDs for this project to prevent IDOR
  const propertyRows = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project!.id))
    .execute();

  const propertyIds = propertyRows.map((p: { id: number }) => p.id);

  if (propertyIds.length === 0) {
    return {
      projectCuid: cuid,
      period: filters.period,
      totalClicks: 0,
      totalImpressions: 0,
      avgCtr: 0,
      avgPosition: 0,
      topQueries: [],
      topPages: [],
    };
  }

  const dailyRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDaily)
          .where(
            and(
              inArray(gscDaily.projectGscPropertyId, propertyIds),
              gte(gscDaily.date, filters.since),
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyCountry)
          .where(
            and(
              inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyCountry.date, filters.since),
              eq(gscDailyCountry.country, filters.country),
            ),
          )
          .execute();

  const totalClicks = dailyRows.reduce(
    (sum: number, row) => sum + (row.clicks || 0),
    0,
  );
  const totalImpressions = dailyRows.reduce(
    (sum: number, row) => sum + (row.impressions || 0),
    0,
  );
  const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
  const avgPosition =
    dailyRows.length > 0
      ? dailyRows.reduce((sum: number, row) => sum + (row.position || 0), 0) /
        dailyRows.length
      : 0;

  const trendMap = new Map<string, TrendPoint>();
  dailyRows.forEach((row) => {
    const date = String(row.date);
    const existing = trendMap.get(date);

    if (existing) {
      existing.clicks += row.clicks || 0;
    } else {
      trendMap.set(date, {
        date,
        clicks: row.clicks || 0,
      });
    }
  });

  const trend = Array.from(trendMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  const topQueries = (
    filters.country === "all"
      ? await db
          .select({
            query: sql`${gscDailyQuery.query}`,
            clicks: sql`SUM(${gscDailyQuery.clicks})`,
            impressions: sql`SUM(${gscDailyQuery.impressions})`,
            position: sql`
              SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, filters.since),
            ),
          )
          .groupBy(sql`${gscDailyQuery.query}`)
          .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
          .limit(10)
          .execute()
      : await db
          .select({
            query: sql`${gscDailyQueryCountry.query}`,
            clicks: sql`SUM(${gscDailyQueryCountry.clicks})`,
            impressions: sql`SUM(${gscDailyQueryCountry.impressions})`,
            position: sql`
              SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, filters.since),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyQueryCountry.query}`)
          .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
          .limit(10)
          .execute()
  ) as TopQuery[];

  const topPages = (
    filters.country === "all"
      ? await db
          .select({
            pageId: sql`MAX(${gscDailyPage.pageId})`,
            pageUrl: sql`${gscDailyPage.pageUrl}`,
            clicks: sql`SUM(${gscDailyPage.clicks})`,
            impressions: sql`SUM(${gscDailyPage.impressions})`,
            position: sql`
              SUM(${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, filters.since),
            ),
          )
          .groupBy(sql`${gscDailyPage.pageUrl}`)
          .orderBy(desc(sql`SUM(${gscDailyPage.clicks})`))
          .limit(10)
          .execute()
      : await db
          .select({
            pageId: sql`MAX(${gscDailyPageCountry.pageId})`,
            pageUrl: sql`${gscDailyPageCountry.pageUrl}`,
            clicks: sql`SUM(${gscDailyPageCountry.clicks})`,
            impressions: sql`SUM(${gscDailyPageCountry.impressions})`,
            position: sql`
              SUM(${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, filters.since),
              eq(gscDailyPageCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
          .orderBy(desc(sql`SUM(${gscDailyPageCountry.clicks})`))
          .limit(10)
          .execute()
  ) as TopPage[];

  const pageIdentityRows = await db
    .select()
    .from(projectPages)
    .where(eq(projectPages.projectId, project!.id))
    .execute();
  const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map(
    (page) => ({
      id: page.id,
      cuid: page.cuid,
      url: page.url,
    }),
  );
  const pageCuidByUrl = new Map(
    pageIdentities.map((page) => [page.url, page.cuid]),
  );
  const pageCuidById = new Map(
    pageIdentities.map((page) => [page.id, page.cuid]),
  );

  return {
    projectCuid: cuid,
    period: filters.period,
    totalClicks,
    totalImpressions,
    avgCtr: Math.round(avgCtr * 10000) / 10000,
    avgPosition: Math.round(avgPosition * 100) / 100,
    trend,
    topQueries: topQueries.map((q: TopQuery) => ({
      query: q.query,
      clicks: toNumber(q.clicks),
      impressions: toNumber(q.impressions),
      ctr:
        toNumber(q.impressions) > 0
          ? Math.round((toNumber(q.clicks) / toNumber(q.impressions)) * 10000) /
            10000
          : 0,
      position: Math.round(toNumber(q.position) * 100) / 100,
    })),
    topPages: topPages
      .map((p: TopPage) => {
        const pageId = toNullableNumber(p.pageId);
        const id =
          pageId !== null
            ? (pageCuidById.get(pageId) ?? pageCuidByUrl.get(p.pageUrl))
            : pageCuidByUrl.get(p.pageUrl);
        if (!id) return null;
        const clicks = toNumber(p.clicks);
        const impressions = toNumber(p.impressions);

        return {
          id,
          url: p.pageUrl,
          clicks,
          impressions,
          ctr:
            impressions > 0
              ? Math.round((clicks / impressions) * 10000) / 10000
              : 0,
          position: Math.round(toNumber(p.position) * 100) / 100,
        };
      })
      .filter((page) => page !== null),
  };
});
