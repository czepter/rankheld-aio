import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import {
  createConcurrencyLimiter,
  type ConcurrencyLimiter,
} from "#server/utils/concurrency";
import type { RankingPeriodTotals } from "#server/utils/project-performance-ranking-counts";

// Max reach aggregations to run against the GSC hypertables at once. Two
// stays well under the memory ceiling that produces Postgres "Out of memory"
// errors on wide date windows while keeping latency low. This bound spans
// queries from gsc-daily-query.repo.ts, gsc-daily-page.repo.ts,
// keyword-query.repo.ts and page.repo.ts together, so it cannot live inside
// a single repository — see those repos' docstrings on `keywordReachCounts`
// / `pageReachCounts`.
const REACH_QUERY_CONCURRENCY = 2;

export type ReachWindow = { startDate: string; endDate: string };

export type PrecomputedCurrentNewReach = {
  keywords: unknown;
  pages: unknown;
};

export type FetchReachTotalsOptions = {
  /**
   * Current-period new-entity counts already derived by the caller (e.g.
   * summed from `firstSeenDailyCounts` in `overview.ts`), or an async resolver
   * returning them. When provided, `fetchReachTotals` skips the two redundant
   * current-period `firstSeenCount` queries.
   */
  precomputedCurrentNew?:
    PrecomputedCurrentNewReach | (() => Promise<PrecomputedCurrentNewReach>);
  /**
   * Optional concurrency-bounded scheduler for TimescaleDB hypertable queries
   * (`gsc_daily_query`, `gsc_daily_page`). Defaults to a local concurrency-2
   * limiter so standalone callers remain memory-bounded.
   */
  runHypertable?: ConcurrencyLimiter;
  /**
   * Optional concurrency-bounded scheduler for non-hypertable queries
   * (`keyword_queries`, `pages`). Defaults to `runHypertable`.
   */
  runStandard?: ConcurrencyLimiter;
};

/**
 * Period "reach": distinct keywords/pages that hit their ranking bucket (or
 * were first seen) at least once in a window, for both the current window
 * and its comparison window — run with bounded concurrency. When
 * `options.precomputedCurrentNew` is supplied, the two current-period
 * `firstSeenCount` queries are skipped and their totals are taken from the
 * caller's precomputed sums.
 */
export async function fetchReachTotals(
  propertyIds: number[],
  projectId: number,
  country: string,
  current: ReachWindow,
  previous: ReachWindow,
  options: FetchReachTotalsOptions = {},
): Promise<{
  currentRankingTotals: RankingPeriodTotals;
  previousRankingTotals: RankingPeriodTotals;
}> {
  const runHypertable =
    options.runHypertable ?? createConcurrencyLimiter(REACH_QUERY_CONCURRENCY);
  const runStandard = options.runStandard ?? runHypertable;

  const currentNewPromise: Promise<PrecomputedCurrentNewReach> =
    options.precomputedCurrentNew !== undefined
      ? typeof options.precomputedCurrentNew === "function"
        ? options.precomputedCurrentNew()
        : Promise.resolve(options.precomputedCurrentNew)
      : Promise.all([
          runStandard(() =>
            keywordQueryRepo.firstSeenCount(
              projectId,
              current.startDate,
              current.endDate,
            ),
          ),
          runStandard(() =>
            pageRepo.firstSeenCount(
              projectId,
              current.startDate,
              current.endDate,
            ),
          ),
        ]).then(([currentNewKeywordReach, currentNewPageReach]) => ({
          keywords: currentNewKeywordReach?.count,
          pages: currentNewPageReach?.count,
        }));

  const [
    currentKeywordReach,
    previousKeywordReach,
    currentPageReach,
    previousPageReach,
    currentNewReach,
    previousNewKeywordReach,
    previousNewPageReach,
  ] = await Promise.all([
    runHypertable(() =>
      gscDailyQueryRepo.keywordReachCounts(
        propertyIds,
        current.startDate,
        current.endDate,
        country,
      ),
    ),
    runHypertable(() =>
      gscDailyQueryRepo.keywordReachCounts(
        propertyIds,
        previous.startDate,
        previous.endDate,
        country,
      ),
    ),
    runHypertable(() =>
      gscDailyPageRepo.pageReachCounts(
        propertyIds,
        current.startDate,
        current.endDate,
        country,
      ),
    ),
    runHypertable(() =>
      gscDailyPageRepo.pageReachCounts(
        propertyIds,
        previous.startDate,
        previous.endDate,
        country,
      ),
    ),
    currentNewPromise,
    runStandard(() =>
      keywordQueryRepo.firstSeenCount(
        projectId,
        previous.startDate,
        previous.endDate,
      ),
    ),
    runStandard(() =>
      pageRepo.firstSeenCount(projectId, previous.startDate, previous.endDate),
    ),
  ]);

  return {
    currentRankingTotals: {
      keywordsTop1: currentKeywordReach?.top1,
      keywordsTop3: currentKeywordReach?.top3,
      keywordsTop10: currentKeywordReach?.top10,
      keywordsTotal: currentKeywordReach?.total,
      pagesTop10: currentPageReach?.top10,
      pagesTotal: currentPageReach?.total,
      newKeywords: currentNewReach.keywords,
      newPages: currentNewReach.pages,
    },
    previousRankingTotals: {
      keywordsTop1: previousKeywordReach?.top1,
      keywordsTop3: previousKeywordReach?.top3,
      keywordsTop10: previousKeywordReach?.top10,
      keywordsTotal: previousKeywordReach?.total,
      pagesTop10: previousPageReach?.top10,
      pagesTotal: previousPageReach?.total,
      newKeywords: previousNewKeywordReach?.count,
      newPages: previousNewPageReach?.count,
    },
  };
}
