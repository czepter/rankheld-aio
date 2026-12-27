import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as serpDayWithheldRepo from "#server/repositories/serp-day-withheld.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import type { RankHistoryPoint } from "~~/shared/types/serp-rankings";
import { subtractDaysIso } from "#server/utils/date-window";
import { isPositionKnown } from "~~/shared/utils/serp-coverage";
import { compareSitesDay } from "./compare-sites";
import { loadCoverage } from "./coverage";
import {
  buildRankHistoryPoints,
  monthlySearchesByMonth,
  ROLLING_RANK_WINDOW_DAYS,
  toFeatures,
  toItems,
} from "./ranking-shapes";

async function loadTrackedKeywordHistory(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
  startDate: string,
  endDate: string,
  includeSpendLimitedDays: boolean,
): Promise<{
  history: RankHistoryPoint[];
  spendLimitedDays: string[];
} | null> {
  // Wave 1: verify tracked keyword belongs to this project.
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return null;

  // Wave 2: load technical unit alongside single-query project lookups that
  // only depend on projectId and tracked.serpKeywordId.
  //
  // listByProject, not listCompetitorsWithSummary: the latter runs
  // latestSerpItemsByKeyword, a 90-day fan-out over every active keyword's
  // items JSON that snapshot.ts already pays once on this same page load.
  // Counting which tracked domains appear on a day needs none of its summary
  // data.
  const [unit, trackedCompetitors, propertyRows, spendLimitedDays] =
    await Promise.all([
      serpKeywordRepo.findById(tracked.serpKeywordId),
      trackedCompetitorRepo.listByProject(projectId),
      gscPropertyRepo.findByProjectIds([projectId]),
      includeSpendLimitedDays
        ? serpDayWithheldRepo.listDates(
            projectId,
            tracked.serpKeywordId,
            startDate,
            endDate,
          )
        : Promise.resolve<string[]>([]),
    ]);
  if (!unit) return null;

  // Fetch a lead-in before the requested range. The rolling fields need
  // `ROLLING_RANK_WINDOW_DAYS` consecutive ranked days and serpMovement needs
  // the previous day, so querying exactly [startDate, endDate] leaves both
  // null across the whole start of every range — the KPI tiles show numbers
  // while their charts stay empty. The warm-up days are trimmed back off in
  // buildRankHistoryPoints.
  const from = subtractDaysIso(startDate, ROLLING_RANK_WINDOW_DAYS - 1);

  // Wave 3: narrow ranking read (keeps `items` because buildRankHistoryPoints
  // computes `serpMovement` unconditionally even with 0 tracked competitors,
  // while dropping `aiOverviewSections` JSONB and 9 unused columns) in parallel
  // with coverage, search volume, and GSC query match.
  const [rankingRows, { coverage }, volumeRow, keywordQuery] =
    await Promise.all([
      serpRankingRepo.listHistoryBySerpKeywordIdInRange(
        unit.id,
        from,
        endDate,
        projectId,
      ),
      loadCoverage(projectId, [unit.id], from, endDate),
      serpKeywordRepo.findVolumeByUnit(
        unit.normalizedKeyword,
        unit.locationCode,
        unit.languageCode,
      ),
      keywordTargetPageRepo.findKeywordQueryByProjectAndNormalizedQuery(
        projectId,
        unit.normalizedKeyword,
      ),
    ]);

  // Wave 4: scoped GSC daily clicks (only when a matching query and project
  // GSC property exist). gscDailyQuery rows are keyed by projectGscPropertyId
  // (not projectId), so scoping to this project's own properties prevents
  // leaking clicks from other tenants' properties that share the query text.
  const clicksByDate = new Map<string, number>();
  const propertyIds = propertyRows.map((p) => p.id);
  if (keywordQuery && propertyIds.length > 0) {
    const clickRows = await gscDailyQueryRepo.queryDetailTrendRows(
      propertyIds,
      startDate,
      endDate,
      keywordQuery.query,
      "all",
    );
    for (const row of clickRows) {
      clicksByDate.set(
        row.date,
        (clicksByDate.get(row.date) ?? 0) + row.clicks,
      );
    }
  }

  const days = rankingRows.map((row) => {
    const items = toItems(row.items);
    const rank = ownRankForDomain(items, domain);
    const covered = coverage(row);
    return {
      date: row.date,
      rank,
      unknown: !isPositionKnown(rank, covered),
      short: !covered.complete,
      checkedDepth: covered.checkedDepth,
      items,
      featureCount: toFeatures(row.features).length,
      compareSites: compareSitesDay(row, domain),
    };
  });

  const volumeByMonth = monthlySearchesByMonth(volumeRow?.monthlySearches);

  return {
    history: buildRankHistoryPoints({
      days,
      clicksByDate,
      trackedCompetitors,
      volumeByMonth,
      fallbackSearchVolume: volumeRow?.searchVolume ?? null,
      fromDate: startDate,
    }),
    spendLimitedDays,
  };
}

/**
 * Rank history for the chart: SERP is the backbone (every measured day gets a
 * point), GSC clicks are left-joined by date and left `null` (never 0) on days
 * GSC reported nothing — the chart must not interpolate across those gaps.
 *
 * Takes an explicit `[startDate, endDate]` window — same date-range contract
 * as the rankings page's trend (server/services/serp/trend.ts), reusing
 * AppPrototypeDateRangeFilter rather than a second, SERP-only time picker.
 */
export async function getTrackedKeywordHistory(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
  startDate: string,
  endDate: string,
): Promise<RankHistoryPoint[] | null> {
  const result = await loadTrackedKeywordHistory(
    projectId,
    domain,
    trackedKeywordCuid,
    startDate,
    endDate,
    false,
  );
  return result?.history ?? null;
}

/**
 * The days in the range on which a spend limit kept this keyword from being
 * checked for the project ("skipped: spend limit"). The days only, never the
 * rank the project did not pay for.
 */
export async function listSpendLimitedDays(
  projectId: number,
  trackedKeywordCuid: string,
  startDate: string,
  endDate: string,
): Promise<string[]> {
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return [];
  return serpDayWithheldRepo.listDates(
    projectId,
    tracked.serpKeywordId,
    startDate,
    endDate,
  );
}

/** The history and its spend-limited days, for the history endpoint. */
export async function getTrackedKeywordHistoryResponse(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
  startDate: string,
  endDate: string,
): Promise<{
  history: RankHistoryPoint[];
  spendLimitedDays: string[];
} | null> {
  return loadTrackedKeywordHistory(
    projectId,
    domain,
    trackedKeywordCuid,
    startDate,
    endDate,
    true,
  );
}
