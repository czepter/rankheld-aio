import { db } from "#server/db";
import {
  gscDaily,
  gscDailyQuery,
  gscDailyPage,
  unassignedKeywordDaily,
  cwvRuns,
  projectSnapshots,
  querySnapshots,
  pageSnapshots,
  queryVolatilities,
  projects,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { and, eq, gte, inArray, lt, lte, desc, sql } from "drizzle-orm";
import { publishProjectEvent } from "#server/utils/events";
import { queues } from "../queues";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

interface T2DeriveJob {
  data: {
    projectId: number;
    triggeredBy?: string;
  };
}

function toDateOnlyString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function daysBefore(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() - days);
  return result;
}

/**
 * Calculate aggregates from raw GSC daily data for a project
 * Returns: { clicks, impressions, ctr, position } summed/averaged over past 30 days
 */
async function calculateProjectAggregates(
  projectId: number,
  beforeDate: Date,
): Promise<{
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}> {
  const thirtyDaysAgo = toDateOnlyString(daysBefore(beforeDate, 30));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  const result = await db
    .select({
      totalClicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`.mapWith(
        Number,
      ),
      totalImpressions:
        sql<number>`COALESCE(SUM(${gscDaily.impressions}), 0)`.mapWith(Number),
      avgCtr: sql<number>`COALESCE(AVG(${gscDaily.ctr}), 0)`.mapWith(Number),
      avgPosition: sql<number>`COALESCE(AVG(${gscDaily.position}), 0)`.mapWith(
        Number,
      ),
      dayCount: sql<number>`COUNT(DISTINCT ${gscDaily.date})`.mapWith(Number),
    })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(gscDaily.projectGscPropertyId, projectGscProperties.id),
    )
    .where(
      and(
        eq(projectGscProperties.projectId, projectId),
        gte(gscDaily.date, thirtyDaysAgo),
        lte(gscDaily.date, beforeDateOnly),
      ),
    );

  const row = result[0] || {
    totalClicks: 0,
    totalImpressions: 0,
    avgCtr: 0,
    avgPosition: 0,
    dayCount: 0,
  };

  return {
    clicks: row.totalClicks,
    impressions: row.totalImpressions,
    ctr: row.avgCtr,
    position: row.avgPosition,
  };
}

/**
 * Calculate average CWV scores from cwv_runs for a project over past 30 days
 */
async function calculateProjectCwvAverages(
  projectId: number,
  beforeDate: Date,
): Promise<{
  avgLcp?: number;
  avgFid?: number;
  avgCls?: number;
  avgInp?: number;
  avgPerformanceScore?: number;
}> {
  const thirtyDaysAgo = new Date(beforeDate);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const result = await db
    .select({
      // toOptionalFloat/Int rather than `val ? parse(val) : undefined`: the
      // falsy check discarded a genuine measurement of 0, making a real "this
      // page scores 0" indistinguishable from "never measured".
      avgLcp: sql<number>`COALESCE(AVG(${cwvRuns.lcp}), null)`.mapWith(
        toOptionalFloat,
      ),
      avgFid: sql<number>`COALESCE(AVG(${cwvRuns.fid}), null)`.mapWith(
        toOptionalFloat,
      ),
      avgCls: sql<number>`COALESCE(AVG(${cwvRuns.cls}), null)`.mapWith(
        toOptionalFloat,
      ),
      avgInp: sql<number>`COALESCE(AVG(${cwvRuns.inp}), null)`.mapWith(
        toOptionalFloat,
      ),
      avgPerformanceScore:
        sql<number>`COALESCE(AVG(${cwvRuns.performanceScore}), null)`.mapWith(
          toOptionalInt,
        ),
    })
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        gte(cwvRuns.capturedAt, thirtyDaysAgo),
        lte(cwvRuns.capturedAt, beforeDate),
      ),
    );

  return result[0] || {};
}

/**
 * Normalize a nullable SQL aggregate into `number | undefined`.
 *
 * Two traps this avoids, both of which were live bugs:
 *
 * 1. A falsy check (`val ? parse(val) : undefined`) throws away a genuine 0,
 *    so a real measurement of zero became indistinguishable from "no data".
 * 2. Drizzle does NOT invoke a `.mapWith()` mapper when the column comes back
 *    NULL — the null passes straight through. Code downstream that guarded
 *    with `!== undefined` therefore saw `null`, treated it as present, and
 *    coerced it to 0 in arithmetic. These helpers are still worth having for
 *    the non-null path, but every consumer must use `== null`, never
 *    `=== undefined`, to test for absence.
 */
function toOptionalFloat(val: unknown): number | undefined {
  if (val === null || val === undefined) return undefined;
  const parsed = parseFloat(String(val));
  return Number.isNaN(parsed) ? undefined : parsed;
}

function toOptionalInt(val: unknown): number | undefined {
  if (val === null || val === undefined) return undefined;
  const parsed = parseInt(String(val), 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * Calculate deltas by comparing current period to 30 days ago
 */
async function calculateVs30dAgoDeltas(
  projectId: number,
  currentAggregates: Awaited<ReturnType<typeof calculateProjectAggregates>>,
  beforeDate: Date,
  currentAvgPerformanceScore?: number,
): Promise<{
  deltaClicks: number;
  deltaCtr: number;
  deltaPerformance?: number;
  changePercent: number;
}> {
  const sixtyDaysAgo = daysBefore(beforeDate, 60);
  const thirtyDaysAgo = daysBefore(beforeDate, 30);
  const sixtyDaysAgoDateOnly = toDateOnlyString(sixtyDaysAgo);
  const thirtyDaysAgoDateOnly = toDateOnlyString(thirtyDaysAgo);

  const priorResult = await db
    .select({
      totalClicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`.mapWith(
        Number,
      ),
      avgCtr: sql<number>`COALESCE(AVG(${gscDaily.ctr}), 0)`.mapWith(Number),
      avgPerformanceScore:
        sql<number>`COALESCE(AVG(${cwvRuns.performanceScore}), null)`.mapWith(
          toOptionalInt,
        ),
    })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(gscDaily.projectGscPropertyId, projectGscProperties.id),
    )
    .leftJoin(
      cwvRuns,
      and(
        eq(cwvRuns.projectId, projectGscProperties.projectId),
        gte(cwvRuns.capturedAt, sixtyDaysAgo),
        // Exclusive upper bound. The current window is
        // [thirtyDaysAgo, beforeDate] inclusive, so an inclusive upper bound
        // here put the day exactly 30 days ago in BOTH aggregates — it counted
        // once as "now" and again as "before", which reports genuinely new
        // data as no change.
        lt(cwvRuns.capturedAt, thirtyDaysAgo),
      ),
    )
    .where(
      and(
        eq(projectGscProperties.projectId, projectId),
        gte(gscDaily.date, sixtyDaysAgoDateOnly),
        lt(gscDaily.date, thirtyDaysAgoDateOnly),
      ),
    );

  const priorRow = priorResult[0] || {
    totalClicks: 0,
    avgCtr: 0,
    avgPerformanceScore: undefined,
  };

  const deltaClicks = currentAggregates.clicks - (priorRow.totalClicks || 0);
  const deltaCtr = currentAggregates.ctr - (priorRow.avgCtr || 0);
  const changePercent =
    (priorRow.totalClicks || 0) > 0
      ? (deltaClicks / (priorRow.totalClicks || 1)) * 100
      : 0;

  return {
    deltaClicks,
    deltaCtr,
    // Performance score now minus performance score then.
    //
    // This was `(currentAggregates.ctr || 0) - priorRow.avgPerformanceScore` —
    // a 0-1 click-through fraction minus a 0-100 Lighthouse score, which is not
    // a quantity in either unit and produced values like -79.8.
    //
    // The `!= null` matters: Drizzle skips a .mapWith() mapper entirely when
    // the column is NULL, so avgPerformanceScore arrives as `null`, not
    // `undefined`, whenever there is no CWV data in the prior window. The old
    // `!== undefined` guard passed for null and `ctr - null` coerced to
    // `ctr - 0`, so this field was silently populated with a bogus number in
    // exactly the case it was written to skip.
    deltaPerformance:
      currentAvgPerformanceScore != null && priorRow.avgPerformanceScore != null
        ? currentAvgPerformanceScore - priorRow.avgPerformanceScore
        : undefined,
    changePercent,
  };
}

/**
 * Get top N queries by clicks over past 30 days
 */
async function getTopQueries(
  projectId: number,
  beforeDate: Date,
  limit: number = 10,
): Promise<
  Array<{
    query: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
    isSynthetic?: boolean;
  }>
> {
  const thirtyDaysAgo = toDateOnlyString(daysBefore(beforeDate, 30));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  // Get all GSC properties for this project first
  const properties = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId));

  const propertyIds = properties.map((p) => p.id);

  if (propertyIds.length === 0) {
    return [];
  }

  const result = await db
    .select({
      query: gscDailyQuery.query,
      clicks: sql<number>`SUM(${gscDailyQuery.clicks})`.mapWith(Number),
      impressions: sql<number>`SUM(${gscDailyQuery.impressions})`.mapWith(
        Number,
      ),
      ctr: sql<number>`AVG(${gscDailyQuery.ctr})`.mapWith(Number),
      position: sql<number>`AVG(${gscDailyQuery.position})`.mapWith(Number),
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        gte(gscDailyQuery.date, thirtyDaysAgo),
        lte(gscDailyQuery.date, beforeDateOnly),
      ),
    )
    .groupBy(gscDailyQuery.query)
    .orderBy((t) => desc(t.clicks))
    .limit(limit);

  const [unassignedRow] = await db
    .select({
      clicks:
        sql<number>`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`.mapWith(
          Number,
        ),
      impressions:
        sql<number>`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`.mapWith(
          Number,
        ),
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        eq(unassignedKeywordDaily.country, UNASSIGNED_KEYWORD_COUNTRY_ALL),
        gte(unassignedKeywordDaily.date, thirtyDaysAgo),
        lte(unassignedKeywordDaily.date, beforeDateOnly),
      ),
    );
  const unassignedClicks = unassignedRow?.clicks ?? 0;
  const unassignedImpressions = unassignedRow?.impressions ?? 0;
  const unassignedQueries =
    unassignedClicks > 0 || unassignedImpressions > 0
      ? [
          {
            query: UNASSIGNED_KEYWORD_QUERY,
            clicks: unassignedClicks,
            impressions: unassignedImpressions,
            ctr:
              unassignedImpressions > 0
                ? unassignedClicks / unassignedImpressions
                : 0,
            position: null,
            isSynthetic: true,
          },
        ]
      : [];

  return [...result, ...unassignedQueries]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, limit);
}

/**
 * Get top N pages by clicks over past 30 days
 */
async function getTopPages(
  projectId: number,
  beforeDate: Date,
  limit: number = 10,
): Promise<
  Array<{
    page: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>
> {
  const thirtyDaysAgo = toDateOnlyString(daysBefore(beforeDate, 30));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  // Get all GSC properties for this project first
  const properties = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId));

  const propertyIds = properties.map((p) => p.id);

  if (propertyIds.length === 0) {
    return [];
  }

  const result = await db
    .select({
      page: gscDailyPage.pageUrl,
      clicks: sql<number>`SUM(${gscDailyPage.clicks})`.mapWith(Number),
      impressions: sql<number>`SUM(${gscDailyPage.impressions})`.mapWith(
        Number,
      ),
      ctr: sql<number>`AVG(${gscDailyPage.ctr})`.mapWith(Number),
      position: sql<number>`AVG(${gscDailyPage.position})`.mapWith(Number),
    })
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        gte(gscDailyPage.date, thirtyDaysAgo),
        lte(gscDailyPage.date, beforeDateOnly),
      ),
    )
    .groupBy(gscDailyPage.pageUrl)
    .orderBy((t) => desc(t.clicks))
    .limit(limit);

  return result;
}

/**
 * Calculate trend direction based on click change percentage
 */
function calculateTrend(
  changePercent: number,
): "positive" | "negative" | "stable" {
  if (changePercent > 5) return "positive";
  if (changePercent < -5) return "negative";
  return "stable";
}

/**
 * Calculate volatility score (0-100) based on variance in clicks/impressions
 * Higher variance = higher volatility score
 */
function calculateVolatilityScore(values: number[]): number {
  if (values.length < 2) return 0;

  // Calculate coefficient of variation (std dev / mean)
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean === 0) return 0;

  const variance =
    values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
    values.length;
  const stdDev = Math.sqrt(variance);
  const coeffVariation = (stdDev / mean) * 100;

  // Cap at 100 and normalize
  return Math.min(coeffVariation, 100);
}

/**
 * Get daily values for a query over past 30 days for volatility calculation
 */
async function getQueryDailyValues(
  projectId: number,
  query: string,
  beforeDate: Date,
  days: number = 30,
): Promise<number[]> {
  const startDate = toDateOnlyString(daysBefore(beforeDate, days));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  // Get all GSC properties for this project first
  const properties = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId));

  const propertyIds = properties.map((p) => p.id);

  if (propertyIds.length === 0) {
    return [];
  }

  const result = await db
    .select({
      clicks: gscDailyQuery.clicks,
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        eq(gscDailyQuery.query, query),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, beforeDateOnly),
      ),
    )
    .orderBy(gscDailyQuery.date);

  return result.map((r) => r.clicks);
}

async function getUnassignedQueryDailyValues(
  projectId: number,
  beforeDate: Date,
  days: number = 30,
): Promise<number[]> {
  const startDate = toDateOnlyString(daysBefore(beforeDate, days));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  const result = await db
    .select({
      clicks: unassignedKeywordDaily.clicks,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        eq(unassignedKeywordDaily.projectId, projectId),
        eq(unassignedKeywordDaily.country, UNASSIGNED_KEYWORD_COUNTRY_ALL),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, beforeDateOnly),
      ),
    )
    .orderBy(unassignedKeywordDaily.date);

  return result.map((r) => r.clicks);
}

/**
 * Get daily values for a page over past 30 days for volatility calculation
 */
async function getPageDailyValues(
  projectId: number,
  page: string,
  beforeDate: Date,
  days: number = 30,
): Promise<number[]> {
  const startDate = toDateOnlyString(daysBefore(beforeDate, days));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  // Get all GSC properties for this project first
  const properties = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId));

  const propertyIds = properties.map((p) => p.id);

  if (propertyIds.length === 0) {
    return [];
  }

  const result = await db
    .select({
      clicks: gscDailyPage.clicks,
    })
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        eq(gscDailyPage.pageUrl, page),
        gte(gscDailyPage.date, startDate),
        lte(gscDailyPage.date, beforeDateOnly),
      ),
    )
    .orderBy(gscDailyPage.date);

  return result.map((r) => r.clicks);
}

/**
 * Count position changes in a query over 30 days
 */
async function countPositionChanges(
  projectId: number,
  query: string,
  beforeDate: Date,
  days: number = 30,
): Promise<number> {
  const startDate = toDateOnlyString(daysBefore(beforeDate, days));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  // Get all GSC properties for this project first
  const properties = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId));

  const propertyIds = properties.map((p) => p.id);

  if (propertyIds.length === 0) {
    return 0;
  }

  const result = await db
    .select({
      position: gscDailyQuery.position,
      date: gscDailyQuery.date,
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        eq(gscDailyQuery.query, query),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, beforeDateOnly),
      ),
    )
    .orderBy(gscDailyQuery.date);

  let changeCount = 0;
  for (let i = 1; i < result.length; i++) {
    if (result[i].position !== result[i - 1].position) {
      changeCount++;
    }
  }

  return changeCount;
}

/**
 * Main T2 derivation processor
 * Aggregates T1 raw data into T2 snapshots
 */
export async function processT2Derive(job: T2DeriveJob) {
  const { projectId } = job.data;

  console.log(`[t2Derive] Processing T2 derivation for project ${projectId}`);

  try {
    // Load project
    const project = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
    });

    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }

    const beforeDate = new Date();
    beforeDate.setHours(0, 0, 0, 0);
    const validForDate = toDateOnlyString(beforeDate);

    // Step 1: Calculate and upsert project_snapshots
    console.log(`[t2Derive] Step 1: Calculating project aggregates`);
    const projectAggs = await calculateProjectAggregates(projectId, beforeDate);
    const cwvAvgs = await calculateProjectCwvAverages(projectId, beforeDate);
    const deltas = await calculateVs30dAgoDeltas(
      projectId,
      projectAggs,
      beforeDate,
      cwvAvgs.avgPerformanceScore,
    );

    // Delete existing snapshot for this date to ensure fresh upsert
    await db
      .delete(projectSnapshots)
      .where(
        and(
          eq(projectSnapshots.projectId, projectId),
          eq(projectSnapshots.validForDate, validForDate),
        ),
      );

    const projectSnapshot = await db
      .insert(projectSnapshots)
      .values({
        projectId,
        validForDate,
        metrics: {
          clicks: projectAggs.clicks,
          impressions: projectAggs.impressions,
          ctr: projectAggs.ctr,
          position: projectAggs.position,
          avg_lcp: cwvAvgs.avgLcp,
          avg_fid: cwvAvgs.avgFid,
          avg_cls: cwvAvgs.avgCls,
          avg_inp: cwvAvgs.avgInp,
          performance_score: cwvAvgs.avgPerformanceScore,
        },
        vs30dAgo: {
          delta_clicks: deltas.deltaClicks,
          delta_ctr: deltas.deltaCtr,
          delta_performance: deltas.deltaPerformance,
          change_percent: deltas.changePercent,
        },
      })
      .returning();

    console.log(
      `[t2Derive] Upserted project_snapshot for project ${projectSnapshot[0]?.projectId}`,
    );

    // Emit progress event
    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-project-snapshots",
        percent_complete: 20,
        eta_seconds: 30,
      },
    });

    // Step 2: Get top 10 queries and upsert query_snapshots
    console.log(`[t2Derive] Step 2: Processing top queries`);
    const topQueries = await getTopQueries(projectId, beforeDate, 10);
    let querySnapshotsInserted = 0;

    // Delete existing query snapshots for this date to ensure fresh upsert
    await db
      .delete(querySnapshots)
      .where(
        and(
          eq(querySnapshots.projectId, projectId),
          eq(querySnapshots.validForDate, validForDate),
        ),
      );

    for (const queryData of topQueries) {
      await db.insert(querySnapshots).values({
        projectId,
        validForDate,
        query: queryData.query,
        clicks: queryData.clicks,
        impressions: queryData.impressions,
        ctr: queryData.ctr,
        position: queryData.position,
      });

      querySnapshotsInserted++;
    }

    console.log(
      `[t2Derive] Upserted ${querySnapshotsInserted} query_snapshots`,
    );

    // Emit progress event
    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-query-snapshots",
        percent_complete: 40,
        eta_seconds: 20,
      },
    });

    // Step 3: Get top 10 pages and upsert page_snapshots
    console.log(`[t2Derive] Step 3: Processing top pages`);
    const topPages = await getTopPages(projectId, beforeDate, 10);
    let pageSnapshotsInserted = 0;

    // Delete existing page snapshots for this date to ensure fresh upsert
    await db
      .delete(pageSnapshots)
      .where(
        and(
          eq(pageSnapshots.projectId, projectId),
          eq(pageSnapshots.validForDate, validForDate),
        ),
      );

    for (const pageData of topPages) {
      await db.insert(pageSnapshots).values({
        projectId,
        pageId: null,
        validForDate,
        clicks: pageData.clicks,
        impressions: pageData.impressions,
        ctr: pageData.ctr,
        position: pageData.position,
      });

      pageSnapshotsInserted++;
    }

    console.log(`[t2Derive] Upserted ${pageSnapshotsInserted} page_snapshots`);

    // Emit progress event
    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-page-snapshots",
        percent_complete: 60,
        eta_seconds: 15,
      },
    });

    // Step 4: Calculate position variance for each top query and upsert query_volatilities
    console.log(`[t2Derive] Step 4: Processing query volatilities`);
    let queryVolatilitiesInserted = 0;

    // Delete existing query volatilities for this date to ensure fresh upsert
    await db
      .delete(queryVolatilities)
      .where(
        and(
          eq(queryVolatilities.projectId, projectId),
          eq(queryVolatilities.validForDate, validForDate),
        ),
      );

    for (const queryData of topQueries) {
      const positionChanges = queryData.isSynthetic
        ? null
        : await countPositionChanges(projectId, queryData.query, beforeDate);
      const dailyValues = queryData.isSynthetic
        ? await getUnassignedQueryDailyValues(projectId, beforeDate)
        : await getQueryDailyValues(projectId, queryData.query, beforeDate);
      const volatilityScore = calculateVolatilityScore(dailyValues);

      // Calculate variance
      const clickVariance =
        dailyValues.length > 1
          ? dailyValues.reduce((sum, val) => {
              const mean =
                dailyValues.reduce((a, b) => a + b, 0) / dailyValues.length;
              return sum + Math.pow(val - mean, 2);
            }, 0) / dailyValues.length
          : 0;

      await db.insert(queryVolatilities).values({
        projectId,
        validForDate,
        query: queryData.query,
        windowDays: 30,
        positionDelta: positionChanges,
        clicksDelta: clickVariance,
        impressionsDelta: 0,
        volatilityScore,
      });

      queryVolatilitiesInserted++;
    }

    console.log(
      `[t2Derive] Upserted ${queryVolatilitiesInserted} query_volatilities`,
    );

    // Emit progress event
    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-volatilities",
        percent_complete: 85,
        eta_seconds: 5,
      },
    });

    // Emit completion event
    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-complete",
        percent_complete: 100,
        eta_seconds: 0,
      },
    });

    console.log(`[t2Derive] T2 derivation complete for project ${projectId}`);

    // Emit cache-warm job to pre-populate Redis
    console.log(`[t2Derive] Emitting cache-warm job for project ${projectId}`);
    await queues.cacheWarm.add(`cache-warm-${projectId}`, {
      projectId,
      triggeredBy: "t2-derive",
    });

    return {
      status: "success",
      projectId,
      projectSnapshotProjectId: projectSnapshot[0]?.projectId,
      querySnapshotsCount: querySnapshotsInserted,
      pageSnapshotsCount: pageSnapshotsInserted,
      queryVolatilitiesCount: queryVolatilitiesInserted,
    };
  } catch (error) {
    console.error(
      `[t2Derive] Error processing T2 derivation for project ${projectId}:`,
      error,
    );

    throw error;
  }
}
