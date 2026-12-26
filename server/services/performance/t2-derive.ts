import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as snapshotRepo from "#server/repositories/snapshot.repo";
import * as unassignedKeywordDailyRepo from "#server/repositories/unassigned-keyword-daily.repo";
import { ServiceError } from "#server/services/errors";
import { findProjectByIdAsSystem } from "#server/services/projects/access";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

import type { SystemContext } from "#server/services/context";

/**
 * Service layer for server/workers/processors/t2-derive.ts (sub-project 5,
 * workers-onto-service-layer). Every helper below is a verbatim move of that
 * processor's module-level functions — only the DB calls were rerouted
 * through repositories; no query shape, ordering, branch, or bug (fixed or
 * still-pinned) changed.
 */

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
 * Calculate aggregates from raw GSC daily data for a project. Returns:
 * { clicks, impressions, ctr, position } summed/averaged over past 30 days.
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

  const row = await gscDailyRepo.projectWindowAggregate(
    projectId,
    thirtyDaysAgo,
    beforeDateOnly,
  );

  return {
    clicks: row.totalClicks,
    impressions: row.totalImpressions,
    ctr: row.avgCtr,
    position: row.avgPosition,
  };
}

/**
 * Calculate average CWV scores from cwv_runs for a project over past 30 days.
 */
async function calculateProjectCwvAverages(
  projectId: number,
  beforeDate: Date,
): Promise<cwvRunRepo.CwvAverages> {
  const thirtyDaysAgo = new Date(beforeDate);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  return cwvRunRepo.averagesByProjectAndWindow(
    projectId,
    thirtyDaysAgo,
    beforeDate,
  );
}

/**
 * Calculate deltas by comparing current period to 30 days ago.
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

  const priorRow = await gscDailyRepo.priorWindowClicksAndCtrWithCwvPerformance(
    projectId,
    sixtyDaysAgoDateOnly,
    thirtyDaysAgoDateOnly,
    sixtyDaysAgo,
    // Exclusive upper bound. The current window is
    // [thirtyDaysAgo, beforeDate] inclusive, so an inclusive upper bound here
    // put the day exactly 30 days ago in BOTH aggregates — it counted once as
    // "now" and again as "before", which reports genuinely new data as no
    // change.
    thirtyDaysAgo,
  );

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
    // The `!= null` matters: Drizzle skips a .mapWith() mapper entirely when
    // the column is NULL, so avgPerformanceScore arrives as `null`, not
    // `undefined`, whenever there is no CWV data in the prior window. An
    // `!== undefined` guard would pass for null and `ctr - null` coerces to
    // `ctr - 0`, silently populating this field in exactly the case it is
    // meant to skip.
    deltaPerformance:
      currentAvgPerformanceScore != null && priorRow.avgPerformanceScore != null
        ? currentAvgPerformanceScore - priorRow.avgPerformanceScore
        : undefined,
    changePercent,
  };
}

/**
 * Get top N queries by clicks over past 30 days.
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

  const propertyIds =
    await gscPropertyRepo.idsByProjectAndOptionalPropertyId(projectId);

  if (propertyIds.length === 0) {
    return [];
  }

  const result = await gscDailyQueryRepo.topQueriesByClicksInWindow(
    propertyIds,
    thirtyDaysAgo,
    beforeDateOnly,
    limit,
  );

  const unassignedRow = await unassignedKeywordDailyRepo.sumByDateRange(
    propertyIds,
    thirtyDaysAgo,
    beforeDateOnly,
    UNASSIGNED_KEYWORD_COUNTRY_ALL,
  );
  const unassignedClicks = Number(unassignedRow?.clicks ?? 0);
  const unassignedImpressions = Number(unassignedRow?.impressions ?? 0);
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
 * Get top N pages by clicks over past 30 days.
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

  const propertyIds =
    await gscPropertyRepo.idsByProjectAndOptionalPropertyId(projectId);

  if (propertyIds.length === 0) {
    return [];
  }

  return gscDailyPageRepo.topPagesByClicksInWindow(
    propertyIds,
    thirtyDaysAgo,
    beforeDateOnly,
    limit,
  );
}

/**
 * Calculate volatility score (0-100) based on variance in clicks/impressions.
 * Higher variance = higher volatility score.
 */
function calculateVolatilityScore(values: number[]): number {
  if (values.length < 2) return 0;

  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean === 0) return 0;

  const variance =
    values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
    values.length;
  const stdDev = Math.sqrt(variance);
  const coeffVariation = (stdDev / mean) * 100;

  return Math.min(coeffVariation, 100);
}

/**
 * Get daily values for a query over past 30 days for volatility calculation.
 */
async function getQueryDailyValues(
  projectId: number,
  query: string,
  beforeDate: Date,
  days: number = 30,
): Promise<number[]> {
  const startDate = toDateOnlyString(daysBefore(beforeDate, days));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  const propertyIds =
    await gscPropertyRepo.idsByProjectAndOptionalPropertyId(projectId);

  if (propertyIds.length === 0) {
    return [];
  }

  return gscDailyQueryRepo.clicksSeriesForQuery(
    propertyIds,
    query,
    startDate,
    beforeDateOnly,
  );
}

async function getUnassignedQueryDailyValues(
  projectId: number,
  beforeDate: Date,
  days: number = 30,
): Promise<number[]> {
  const startDate = toDateOnlyString(daysBefore(beforeDate, days));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  return unassignedKeywordDailyRepo.clicksSeriesForProject(
    projectId,
    UNASSIGNED_KEYWORD_COUNTRY_ALL,
    startDate,
    beforeDateOnly,
  );
}

// NOTE: `getPageDailyValues` (a per-page clicks-series lookup, analogous to
// `getQueryDailyValues`) was defined in the original t2-derive.ts but never
// called anywhere in `processT2Derive` — the query_volatilities loop only
// ever iterates `topQueries`, never `topPages`. It is genuinely dead code in
// the original, same as the also-unused `calculateTrend` helper, so neither
// is ported here; `gscDailyPageRepo.clicksSeriesForPage` (added for it) is
// kept in the repository in case a future caller needs the exact same query
// shape.

/**
 * Count position changes in a query over 30 days.
 */
async function countPositionChanges(
  projectId: number,
  query: string,
  beforeDate: Date,
  days: number = 30,
): Promise<number> {
  const startDate = toDateOnlyString(daysBefore(beforeDate, days));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  const propertyIds =
    await gscPropertyRepo.idsByProjectAndOptionalPropertyId(projectId);

  if (propertyIds.length === 0) {
    return 0;
  }

  const result = await gscDailyQueryRepo.positionSeriesForQuery(
    propertyIds,
    query,
    startDate,
    beforeDateOnly,
  );

  let changeCount = 0;
  for (let i = 1; i < result.length; i++) {
    const current = result[i];
    const previous = result[i - 1];
    if (current && previous && current.position !== previous.position) {
      changeCount++;
    }
  }

  return changeCount;
}

export type T2DeriveResult = {
  status: "success";
  projectId: number;
  projectSnapshotProjectId: number | undefined;
  querySnapshotsCount: number;
  pageSnapshotsCount: number;
  queryVolatilitiesCount: number;
};

/**
 * Runs the full T2 derivation for a project: aggregates T1 raw data into
 * project/query/page snapshots and query volatilities. Returns the same
 * summary shape `processT2Derive` used to return directly; the processor
 * layers its progress events and the cache-warm enqueue around this call.
 *
 * Throws `ServiceError(404, "Project ${projectId} not found")` when the
 * project does not exist. The message is verbatim what this threw as a plain
 * `Error` before, because the processor's characterization test pins the
 * text; the class changed so the worker adapter can tell "this job names a
 * row that is gone" from "something broke" and dead-letter the first without
 * retrying it three times. `ServiceError` is the layer-correct way to say
 * that — services cannot import bullmq, exactly as they cannot import h3.
 * See server/workers/lib/job-failures.ts for the translation.
 */
export async function runT2Derive(
  system: SystemContext,
  projectId: number,
  now: Date,
): Promise<T2DeriveResult> {
  const project = await findProjectByIdAsSystem(system, projectId);

  if (!project) {
    throw new ServiceError(404, `Project ${projectId} not found`);
  }

  const beforeDate = new Date(now);
  beforeDate.setHours(0, 0, 0, 0);
  const validForDate = toDateOnlyString(beforeDate);

  // Step 1: project_snapshots
  const projectAggs = await calculateProjectAggregates(projectId, beforeDate);
  const cwvAvgs = await calculateProjectCwvAverages(projectId, beforeDate);
  const deltas = await calculateVs30dAgoDeltas(
    projectId,
    projectAggs,
    beforeDate,
    cwvAvgs.avgPerformanceScore,
  );

  await snapshotRepo.deleteProjectSnapshot(projectId, validForDate);

  const projectSnapshot = await snapshotRepo.insertProjectSnapshot({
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
      performance_score: cwvAvgs.avgPerformanceScore,
    },
    vs30dAgo: {
      delta_clicks: deltas.deltaClicks,
      delta_ctr: deltas.deltaCtr,
      delta_performance: deltas.deltaPerformance,
      change_percent: deltas.changePercent,
    },
  });

  // Step 2: query_snapshots
  const topQueries = await getTopQueries(projectId, beforeDate, 10);
  let querySnapshotsInserted = 0;

  await snapshotRepo.deleteQuerySnapshots(projectId, validForDate);

  for (const queryData of topQueries) {
    await snapshotRepo.insertQuerySnapshot({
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

  // Step 3: page_snapshots
  const topPages = await getTopPages(projectId, beforeDate, 10);
  let pageSnapshotsInserted = 0;

  await snapshotRepo.deletePageSnapshots(projectId, validForDate);

  for (const pageData of topPages) {
    await snapshotRepo.insertPageSnapshot({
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

  // Step 4: query_volatilities
  let queryVolatilitiesInserted = 0;

  await snapshotRepo.deleteQueryVolatilities(projectId, validForDate);

  for (const queryData of topQueries) {
    const positionChanges = queryData.isSynthetic
      ? null
      : await countPositionChanges(projectId, queryData.query, beforeDate);
    const dailyValues = queryData.isSynthetic
      ? await getUnassignedQueryDailyValues(projectId, beforeDate)
      : await getQueryDailyValues(projectId, queryData.query, beforeDate);
    const volatilityScore = calculateVolatilityScore(dailyValues);

    const clickVariance =
      dailyValues.length > 1
        ? dailyValues.reduce((sum, val) => {
            const mean =
              dailyValues.reduce((a, b) => a + b, 0) / dailyValues.length;
            return sum + Math.pow(val - mean, 2);
          }, 0) / dailyValues.length
        : 0;

    await snapshotRepo.insertQueryVolatility({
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

  return {
    status: "success",
    projectId,
    projectSnapshotProjectId: projectSnapshot[0]?.projectId,
    querySnapshotsCount: querySnapshotsInserted,
    pageSnapshotsCount: pageSnapshotsInserted,
    queryVolatilitiesCount: queryVolatilitiesInserted,
  };
}
