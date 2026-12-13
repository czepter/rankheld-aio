import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { mapWithConcurrency } from "#server/utils/concurrency";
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

/**
 * Period "reach": distinct keywords/pages that hit their ranking bucket (or
 * were first seen) at least once in a window, for both the current window
 * and its comparison window — eight aggregations total, run with bounded
 * concurrency. Moved from server/api/projects/[cuid]/overview.get.ts's
 * `reachTasks` array unchanged.
 */
export async function fetchReachTotals(
  propertyIds: number[],
  projectId: number,
  country: string,
  current: ReachWindow,
  previous: ReachWindow,
): Promise<{
  currentRankingTotals: RankingPeriodTotals;
  previousRankingTotals: RankingPeriodTotals;
}> {
  const reachTasks: Array<() => Promise<unknown>> = [
    () =>
      gscDailyQueryRepo.keywordReachCounts(
        propertyIds,
        current.startDate,
        current.endDate,
        country,
      ),
    () =>
      gscDailyQueryRepo.keywordReachCounts(
        propertyIds,
        previous.startDate,
        previous.endDate,
        country,
      ),
    () =>
      gscDailyPageRepo.pageReachCounts(
        propertyIds,
        current.startDate,
        current.endDate,
        country,
      ),
    () =>
      gscDailyPageRepo.pageReachCounts(
        propertyIds,
        previous.startDate,
        previous.endDate,
        country,
      ),
    () =>
      keywordQueryRepo.firstSeenCount(
        projectId,
        current.startDate,
        current.endDate,
      ),
    () =>
      keywordQueryRepo.firstSeenCount(
        projectId,
        previous.startDate,
        previous.endDate,
      ),
    () =>
      pageRepo.firstSeenCount(projectId, current.startDate, current.endDate),
    () =>
      pageRepo.firstSeenCount(projectId, previous.startDate, previous.endDate),
  ];

  const [
    currentKeywordReach,
    previousKeywordReach,
    currentPageReach,
    previousPageReach,
    currentNewKeywordReach,
    previousNewKeywordReach,
    currentNewPageReach,
    previousNewPageReach,
  ] = (await mapWithConcurrency(reachTasks, REACH_QUERY_CONCURRENCY, (task) =>
    task(),
  )) as [
    Awaited<ReturnType<typeof gscDailyQueryRepo.keywordReachCounts>>,
    Awaited<ReturnType<typeof gscDailyQueryRepo.keywordReachCounts>>,
    Awaited<ReturnType<typeof gscDailyPageRepo.pageReachCounts>>,
    Awaited<ReturnType<typeof gscDailyPageRepo.pageReachCounts>>,
    Awaited<ReturnType<typeof keywordQueryRepo.firstSeenCount>>,
    Awaited<ReturnType<typeof keywordQueryRepo.firstSeenCount>>,
    Awaited<ReturnType<typeof pageRepo.firstSeenCount>>,
    Awaited<ReturnType<typeof pageRepo.firstSeenCount>>,
  ];

  return {
    currentRankingTotals: {
      keywordsTop1: currentKeywordReach?.top1,
      keywordsTop3: currentKeywordReach?.top3,
      keywordsTop10: currentKeywordReach?.top10,
      keywordsTotal: currentKeywordReach?.total,
      pagesTop10: currentPageReach?.top10,
      pagesTotal: currentPageReach?.total,
      newKeywords: currentNewKeywordReach?.count,
      newPages: currentNewPageReach?.count,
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
