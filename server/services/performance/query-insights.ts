import type { Actor } from "#server/services/context";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as queryInsightsRepo from "#server/repositories/query-insights.repo";
import { resolveBrandScope } from "#server/services/gsc/brand";
import { requireProjectAccess } from "#server/services/projects/access";
import { withDbRetry } from "#server/utils/db-retry";
import { subtractDaysIso } from "#server/utils/date-window";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type {
  QueryOpportunityRow,
  QueryPositionBucket,
  QueryPositionBucketRow,
} from "#server/repositories/query-insights.repo";

/**
 * How far back a single request may scan, regardless of what the caller asks
 * for. Matches the bound the ranking history already uses: an unbounded
 * historical scan is what produced the TimescaleDB `53200 Out of memory`
 * failures, and the number of chunks touched is the thing that has to stay
 * capped.
 */
export const MAX_LOOKBACK_DAYS = 90;

export const OPPORTUNITY_LIMIT = 25;

const BUCKET_ORDER: QueryPositionBucket[] = [
  "top3",
  "top4to10",
  "top11to20",
  "top21to50",
  "top51plus",
];

export type QueryInsightsResult = {
  /** Always all five buckets, in rank order, zero-filled — the UI renders a fixed axis. */
  positionBuckets: {
    bucket: QueryPositionBucket;
    queries: number;
    clicks: number;
    impressions: number;
  }[];
  totalQueries: number;
  /**
   * `id` is the keyword_queries cuid, needed to link a row to its detail page.
   * It is null for a query the project has no keyword_queries row for — the
   * normal case deep in the long tail — and such a row renders unlinked
   * rather than pointing at a detail page that cannot resolve.
   */
  opportunities: (QueryOpportunityRow & { id: string | null })[];
  /** The window actually scanned, which may be shorter than the one requested. */
  scannedFrom: string;
};

const zeroFill = (rows: QueryPositionBucketRow[]) => {
  const byBucket = new Map(rows.map((row) => [row.bucket, row]));

  return BUCKET_ORDER.map((bucket) => ({
    bucket,
    queries: Number(byBucket.get(bucket)?.queries ?? 0),
    clicks: Number(byBucket.get(bucket)?.clicks ?? 0),
    impressions: Number(byBucket.get(bucket)?.impressions ?? 0),
  }));
};

/**
 * The two Search-Console diagnosis cards — position distribution and
 * low-CTR opportunities — served from one aggregation because they are one
 * question asked twice: how are this project's queries spread across the
 * result page, and which of them are being under-clicked where they stand.
 *
 * Both numbers are computed in SQL over the whole window. Deriving them in
 * the client from the queries list would silently describe only its top 500
 * rows by clicks, which is biased towards good positions and, for the
 * opportunity list, excludes exactly the long tail the card exists to find.
 */
export async function getProjectQueryInsights(
  userId: Actor,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
): Promise<QueryInsightsResult> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((property) => property.id);

  const earliest = subtractDaysIso(filters.endDate, MAX_LOOKBACK_DAYS);
  const scannedFrom =
    filters.startDate < earliest ? earliest : filters.startDate;

  if (propertyIds.length === 0) {
    return {
      positionBuckets: zeroFill([]),
      totalQueries: 0,
      opportunities: [],
      scannedFrom,
    };
  }

  const brandScope = await resolveBrandScope(project.id, filters.brand);

  const [buckets, opportunities] = await withDbRetry(() =>
    Promise.all([
      queryInsightsRepo.queryPositionBuckets(
        propertyIds,
        scannedFrom,
        filters.endDate,
        filters.country,
        brandScope,
      ),
      queryInsightsRepo.queryCtrOpportunities(
        propertyIds,
        scannedFrom,
        filters.endDate,
        filters.country,
        OPPORTUNITY_LIMIT,
        brandScope,
      ),
    ]),
  );

  const positionBuckets = zeroFill(buckets);

  // Only the ~25 opportunity rows need an identity, so the lookup happens
  // after the aggregation rather than joining keyword_queries into it.
  const normalizedOpportunityQueries = Array.from(
    new Set(
      opportunities.map((row) => normalizeProjectKeywordQuery(row.query)),
    ),
  );
  const idByNormalizedQuery = normalizedOpportunityQueries.length
    ? await keywordQueryRepo.cuidsByNormalizedQueries(
        project.id,
        normalizedOpportunityQueries,
      )
    : new Map<string, string>();

  return {
    positionBuckets,
    totalQueries: positionBuckets.reduce(
      (sum, bucket) => sum + bucket.queries,
      0,
    ),
    opportunities: opportunities.map((row) => ({
      id:
        idByNormalizedQuery.get(normalizeProjectKeywordQuery(row.query)) ??
        null,
      query: row.query,
      clicks: Number(row.clicks),
      impressions: Number(row.impressions),
      ctr: Number(row.ctr),
      position: Number(row.position),
      bucketCtr: Number(row.bucketCtr),
    })),
    scannedFrom,
  };
}
