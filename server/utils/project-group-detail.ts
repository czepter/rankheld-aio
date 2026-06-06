/**
 * Keyword-group metric aggregation.
 *
 * A group's metrics are the roll-up of its member queries. Membership is
 * resolved in JS against the small `keywordQueries` set (see
 * shared/utils/keyword-group-match.ts); the GSC hypertable is then queried with
 * a bounded `query IN (...)` and aggregated per query into the rows below.
 *
 * Weighted position is summed as separate numerator/denominator totals (not as a
 * pre-divided ratio) so combining members stays exact:
 *   groupPosition = SUM(position * weight) / SUM(weight)   across all members.
 *
 * The group's daily trend and ranking pages reuse `aggregateProjectQueryDetail`
 * directly in the endpoint (it already buckets by date and sums across the set).
 */

export type KeywordGroupQueryMetricRow = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  /** SUM(position * weight) over the full window. */
  positionWeightedTotal: unknown;
  /** SUM(weight) over the full window, weight = max(impressions, 1). */
  positionWeight: unknown;
  /** SUM(position * weight) over the recent window (last 7 days). */
  recentWeightedTotal: unknown;
  recentWeight: unknown;
  /** SUM(position * weight) over the previous window (days 7-14). */
  previousWeightedTotal: unknown;
  previousWeight: unknown;
};

export type KeywordGroupMetrics = {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  /** previousPosition - recentPosition (rank ↑ = positive), or null if unknown. */
  change: number | null;
};

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

/**
 * Roll a set of per-query metric rows into a single group metric.
 * Passing a single-row array yields that one query's metrics, so member rows in
 * the detail table use the same code path as the group total.
 */
export function aggregateKeywordGroupMetrics(
  rows: readonly KeywordGroupQueryMetricRow[],
): KeywordGroupMetrics {
  let clicks = 0;
  let impressions = 0;
  let positionWeightedTotal = 0;
  let positionWeight = 0;
  let recentWeightedTotal = 0;
  let recentWeight = 0;
  let previousWeightedTotal = 0;
  let previousWeight = 0;

  for (const row of rows) {
    clicks += toNumber(row.clicks);
    impressions += toNumber(row.impressions);
    positionWeightedTotal += toNumber(row.positionWeightedTotal);
    positionWeight += toNumber(row.positionWeight);
    recentWeightedTotal += toNumber(row.recentWeightedTotal);
    recentWeight += toNumber(row.recentWeight);
    previousWeightedTotal += toNumber(row.previousWeightedTotal);
    previousWeight += toNumber(row.previousWeight);
  }

  const position = ratio(positionWeightedTotal, positionWeight);
  const recentPosition = ratio(recentWeightedTotal, recentWeight);
  const previousPosition = ratio(previousWeightedTotal, previousWeight);
  const change =
    recentPosition !== null && previousPosition !== null
      ? Math.round((previousPosition - recentPosition) * 10) / 10
      : null;

  return {
    clicks,
    impressions,
    ctr:
      impressions > 0
        ? Math.round((clicks / impressions) * 100 * 100) / 100
        : 0,
    position: position !== null ? Math.round(position * 100) / 100 : null,
    change,
  };
}
