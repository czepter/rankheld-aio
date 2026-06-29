import { db } from "#server/db";
import {
  gscDaily,
  gscDailyCountry,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  projectGscProperties,
  projects,
  unassignedKeywordDaily,
} from "#server/db/schema.postgres";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateProjectDailyPerformanceDetails,
  type ProjectDailyPerformanceDriverInputRow,
  type ProjectDailyPerformanceMetricRow,
  type ProjectDailyPerformanceUnassignedInputRow,
} from "#server/utils/project-daily-performance-details";
import { UNASSIGNED_KEYWORD_COUNTRY_ALL } from "~~/shared/utils/project-unassigned-keyword";

type ProjectRow = {
  id: number;
};

type PropertyRow = {
  id: number;
};

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function addIsoDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const query = getQuery(event);
  const selectedDate = Array.isArray(query.date) ? query.date[0] : query.date;

  if (!isIsoDate(selectedDate)) {
    throw createError({
      statusCode: 400,
      message: "A valid date query parameter is required.",
    });
  }

  const filters = getProjectPerformanceRequestFilters(event);
  const baselineStartDate = addIsoDays(selectedDate, -7);
  const baselineEndDate = addIsoDays(selectedDate, -1);
  const { cuid } = getRouterParams(event);

  const projectRows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) {
    throw createError({ statusCode: 404 });
  }

  const project = projectRows[0] as ProjectRow;
  const propertyRows = (await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .execute()) as PropertyRow[];
  const propertyIds = propertyRows.map((row) => row.id);

  if (propertyIds.length === 0) {
    return aggregateProjectDailyPerformanceDetails({
      baselineDailyRows: [],
      baselineDriverRows: [],
      baselineUnassignedRows: [],
      dailyRows: [],
      date: selectedDate,
      driverRows: [],
      unassignedRows: [],
    });
  }

  const dailyRows = (
    filters.country === "all"
      ? await db
          .select({
            date: sql<string>`${gscDaily.date}`,
            clicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDaily.impressions}), 0)`,
            position: sql<number>`
              SUM(${gscDaily.position} * CASE WHEN ${gscDaily.impressions} > 0 THEN ${gscDaily.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDaily.impressions} > 0 THEN ${gscDaily.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDaily)
          .where(
            and(
              inArray(gscDaily.projectGscPropertyId, propertyIds),
              eq(gscDaily.date, selectedDate),
            ),
          )
          .groupBy(sql`${gscDaily.date}`)
          .execute()
      : await db
          .select({
            date: sql<string>`${gscDailyCountry.date}`,
            clicks: sql<number>`COALESCE(SUM(${gscDailyCountry.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyCountry.impressions}), 0)`,
            position: sql<number>`
              SUM(${gscDailyCountry.position} * CASE WHEN ${gscDailyCountry.impressions} > 0 THEN ${gscDailyCountry.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyCountry.impressions} > 0 THEN ${gscDailyCountry.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyCountry)
          .where(
            and(
              inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
              eq(gscDailyCountry.date, selectedDate),
              eq(gscDailyCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyCountry.date}`)
          .execute()
  ) as ProjectDailyPerformanceMetricRow[];

  const baselineDailyRows = (
    filters.country === "all"
      ? await db
          .select({
            date: sql<string>`${gscDaily.date}`,
            clicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDaily.impressions}), 0)`,
            position: sql<number>`
              SUM(${gscDaily.position} * CASE WHEN ${gscDaily.impressions} > 0 THEN ${gscDaily.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDaily.impressions} > 0 THEN ${gscDaily.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDaily)
          .where(
            and(
              inArray(gscDaily.projectGscPropertyId, propertyIds),
              gte(gscDaily.date, baselineStartDate),
              lte(gscDaily.date, baselineEndDate),
            ),
          )
          .groupBy(sql`${gscDaily.date}`)
          .execute()
      : await db
          .select({
            date: sql<string>`${gscDailyCountry.date}`,
            clicks: sql<number>`COALESCE(SUM(${gscDailyCountry.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyCountry.impressions}), 0)`,
            position: sql<number>`
              SUM(${gscDailyCountry.position} * CASE WHEN ${gscDailyCountry.impressions} > 0 THEN ${gscDailyCountry.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyCountry.impressions} > 0 THEN ${gscDailyCountry.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyCountry)
          .where(
            and(
              inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyCountry.date, baselineStartDate),
              lte(gscDailyCountry.date, baselineEndDate),
              eq(gscDailyCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyCountry.date}`)
          .execute()
  ) as ProjectDailyPerformanceMetricRow[];

  const driverRows = (
    filters.country === "all"
      ? await db
          .select({
            date: sql<string>`${gscDailyQueryPage.date}`,
            query: sql<string>`${gscDailyQueryPage.query}`,
            pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
            pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
            clicks: sql<number>`COALESCE(SUM(${gscDailyQueryPage.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyQueryPage.impressions}), 0)`,
            position: sql<number>`
              SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyQueryPage)
          .where(
            and(
              inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
              eq(gscDailyQueryPage.date, selectedDate),
            ),
          )
          .groupBy(
            sql`${gscDailyQueryPage.date}`,
            sql`${gscDailyQueryPage.query}`,
            sql`${gscDailyQueryPage.pageUrl}`,
          )
          .orderBy(
            desc(sql`SUM(${gscDailyQueryPage.clicks})`),
            desc(sql`SUM(${gscDailyQueryPage.impressions})`),
          )
          .limit(100)
          .execute()
      : await db
          .select({
            date: sql<string>`${gscDailyQueryCountry.date}`,
            query: sql<string>`${gscDailyQueryCountry.query}`,
            pageId: sql<number | null>`NULL`,
            pageUrl: sql<string | null>`NULL`,
            clicks: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.impressions}), 0)`,
            position: sql<number>`
              SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              eq(gscDailyQueryCountry.date, selectedDate),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .groupBy(
            sql`${gscDailyQueryCountry.date}`,
            sql`${gscDailyQueryCountry.query}`,
          )
          .orderBy(
            desc(sql`SUM(${gscDailyQueryCountry.clicks})`),
            desc(sql`SUM(${gscDailyQueryCountry.impressions})`),
          )
          .limit(100)
          .execute()
  ) as ProjectDailyPerformanceDriverInputRow[];

  const baselineDriverRows = (
    filters.country === "all"
      ? await db
          .select({
            date: sql<string>`${gscDailyQueryPage.date}`,
            query: sql<string>`${gscDailyQueryPage.query}`,
            pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
            pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
            clicks: sql<number>`COALESCE(SUM(${gscDailyQueryPage.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyQueryPage.impressions}), 0)`,
            position: sql<number>`
              SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyQueryPage)
          .where(
            and(
              inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryPage.date, baselineStartDate),
              lte(gscDailyQueryPage.date, baselineEndDate),
            ),
          )
          .groupBy(
            sql`${gscDailyQueryPage.date}`,
            sql`${gscDailyQueryPage.query}`,
            sql`${gscDailyQueryPage.pageUrl}`,
          )
          .execute()
      : await db
          .select({
            date: sql<string>`${gscDailyQueryCountry.date}`,
            query: sql<string>`${gscDailyQueryCountry.query}`,
            pageId: sql<number | null>`NULL`,
            pageUrl: sql<string | null>`NULL`,
            clicks: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.impressions}), 0)`,
            position: sql<number>`
              SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, baselineStartDate),
              lte(gscDailyQueryCountry.date, baselineEndDate),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .groupBy(
            sql`${gscDailyQueryCountry.date}`,
            sql`${gscDailyQueryCountry.query}`,
          )
          .execute()
  ) as ProjectDailyPerformanceDriverInputRow[];

  const unassignedCountry =
    filters.country === "all"
      ? UNASSIGNED_KEYWORD_COUNTRY_ALL
      : filters.country;
  const unassignedRows = (await db
    .select({
      date: sql<string>`${unassignedKeywordDaily.date}`,
      clicks: sql<number>`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`,
      impressions: sql<number>`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`,
      position: sql<number | null>`NULL`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        eq(unassignedKeywordDaily.date, selectedDate),
        eq(unassignedKeywordDaily.country, unassignedCountry),
      ),
    )
    .groupBy(sql`${unassignedKeywordDaily.date}`)
    .execute()) as ProjectDailyPerformanceUnassignedInputRow[];
  const baselineUnassignedRows = (await db
    .select({
      date: sql<string>`${unassignedKeywordDaily.date}`,
      clicks: sql<number>`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`,
      impressions: sql<number>`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`,
      position: sql<number | null>`NULL`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, baselineStartDate),
        lte(unassignedKeywordDaily.date, baselineEndDate),
        eq(unassignedKeywordDaily.country, unassignedCountry),
      ),
    )
    .groupBy(sql`${unassignedKeywordDaily.date}`)
    .execute()) as ProjectDailyPerformanceUnassignedInputRow[];

  return aggregateProjectDailyPerformanceDetails({
    baselineDailyRows,
    baselineDriverRows,
    baselineUnassignedRows,
    dailyRows,
    date: selectedDate,
    driverRows,
    unassignedRows,
  });
});
