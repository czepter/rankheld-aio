import type { Actor } from "#server/services/context";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as queryInsightsRepo from "#server/repositories/query-insights.repo";
import { resolveBrandScope } from "#server/services/gsc/brand";
import {
  getProjectQueryInsights,
  MAX_LOOKBACK_DAYS,
  OPPORTUNITY_LIMIT,
  type QueryInsightsResult,
} from "#server/services/performance/query-insights";
import {
  loadBingWindow,
  normalizeQueryKey,
} from "#server/services/performance/search-performance-bing";
import {
  bingSiteIdFor,
  inBrandScope,
} from "#server/services/performance/search-performance-blocks";
import {
  BUCKET_ORDER,
  chanceRowsAgainst,
  meansOf,
  emptyBuckets,
  mergeBuckets,
  statOf,
  statOfBing,
  addStats,
  type BucketTotals,
  type ChanceInput,
  type QueryTotal,
  type WindowStat,
} from "#server/services/performance/search-performance-blocks-math";
import { requireProjectAccess } from "#server/services/projects/access";
import { subtractDaysIso } from "#server/utils/date-window";
import { withDbRetry } from "#server/utils/db-retry";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

function toResult(
  buckets: BucketTotals,
  chances: ReturnType<typeof chanceRowsAgainst>,
  ids: ReadonlyMap<string, string>,
  scannedFrom: string,
): QueryInsightsResult {
  const positionBuckets = BUCKET_ORDER.map((bucket) => ({
    bucket,
    ...buckets[bucket],
  }));
  return {
    positionBuckets,
    totalQueries: positionBuckets.reduce((sum, row) => sum + row.queries, 0),
    opportunities: chances.map((row) => ({
      id: ids.get(normalizeProjectKeywordQuery(row.query)) ?? null,
      query: row.query,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
      bucketCtr: row.bucketCtr,
    })),
    scannedFrom,
  };
}

/**
 * The position buckets and the chances of one source. `google` is the Google
 * answer untouched; `bing` and `all` run the same buckets and the same CTR
 * comparison over Bing's queries of the whole weeks in the window, and for
 * `all` over Google's and Bing's together, one row per normalized query.
 */
export async function getSearchPerformanceQueryInsights(
  userId: Actor,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  source: SearchPerformanceSource,
): Promise<QueryInsightsResult> {
  if (source === "google") {
    return getProjectQueryInsights(userId, projectCuid, filters);
  }
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const siteId = await bingSiteIdFor(project.id, source, filters.country);
  if (siteId === null && source === "all") {
    return getProjectQueryInsights(userId, projectCuid, filters);
  }

  const earliest = subtractDaysIso(filters.endDate, MAX_LOOKBACK_DAYS);
  const scannedFrom =
    filters.startDate < earliest ? earliest : filters.startDate;
  if (siteId === null) {
    return toResult(emptyBuckets(), [], new Map(), scannedFrom);
  }

  const scope = await resolveBrandScope(project.id, filters.brand);
  const bingWindow = await loadBingWindow(siteId, scannedFrom, filters.endDate);
  const bing = new Map<string, WindowStat>();
  for (const [key, stat] of inBrandScope(bingWindow.queries, scope)) {
    bing.set(key, statOfBing(stat));
  }

  const googleBuckets = emptyBuckets();
  const googleRows = new Map<string, QueryTotal[]>();
  let googleSums: queryInsightsRepo.ChanceBucketSum[] = [];
  let propertyIds: number[] = [];
  if (source === "all") {
    const properties = await gscPropertyRepo.findByProjectIds([project.id]);
    propertyIds = properties.map((property) => property.id);
    if (propertyIds.length > 0) {
      const [buckets, sums, overlap] = await withDbRetry(() =>
        Promise.all([
          queryInsightsRepo.queryPositionBuckets(
            propertyIds,
            scannedFrom,
            filters.endDate,
            filters.country,
            scope,
          ),
          queryInsightsRepo.chanceBucketSums(
            propertyIds,
            scannedFrom,
            filters.endDate,
            filters.country,
            [...bing.keys()],
            scope,
          ),
          queryInsightsRepo.queryTotalsForKeys(
            propertyIds,
            scannedFrom,
            filters.endDate,
            filters.country,
            [...bing.keys()],
          ),
        ]),
      );
      for (const row of buckets) {
        googleBuckets[row.bucket] = {
          queries: Number(row.queries),
          clicks: Number(row.clicks),
          impressions: Number(row.impressions),
        };
      }
      googleSums = sums;
      for (const row of overlap) {
        const key = normalizeQueryKey(row.query);
        if (!key) continue;
        googleRows.set(key, [...(googleRows.get(key) ?? []), row]);
      }
    }
  }

  const buckets = mergeBuckets(googleBuckets, googleRows, bing);

  /* The keys Bing knows are added up with Google's, so each counts once;
     the mean of a bucket also counts Google's other page-one queries, which
     are then read once more, only those below that mean. */
  const merged: ChanceInput[] = [];
  for (const [key, bingStat] of bing) {
    const rows = googleRows.get(key) ?? [];
    const stat = rows.reduce(
      (sum, row) => addStats(sum, statOf(row)),
      bingStat,
    );
    merged.push({ query: rows[0]?.query ?? key, stat });
  }
  const means = meansOf(merged, googleSums);
  const googleOnly =
    source === "all" && propertyIds.length > 0
      ? await withDbRetry(() =>
          queryInsightsRepo.chanceRowsBelowMean(
            propertyIds,
            scannedFrom,
            filters.endDate,
            filters.country,
            [...bing.keys()],
            {
              top3: means.get("top3") ?? null,
              top4to10: means.get("top4to10") ?? null,
            },
            OPPORTUNITY_LIMIT,
            scope,
          ),
        )
      : [];
  const candidates: ChanceInput[] = [
    ...googleOnly.map((row) => ({ query: row.query, stat: statOf(row) })),
    ...merged,
  ];
  const chances = chanceRowsAgainst(candidates, means, OPPORTUNITY_LIMIT);

  const normalizedChanceQueries = Array.from(
    new Set(chances.map((row) => normalizeProjectKeywordQuery(row.query))),
  );
  const ids = normalizedChanceQueries.length
    ? await keywordQueryRepo.cuidsByNormalizedQueries(
        project.id,
        normalizedChanceQueries,
      )
    : new Map<string, string>();
  return toResult(buckets, chances, ids, scannedFrom);
}
