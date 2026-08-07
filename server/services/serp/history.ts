import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import type { RankHistoryPoint } from "~~/shared/types/serp-rankings";
import {
  buildRankHistoryPoints,
  monthlySearchesByMonth,
  toFeatures,
  toItems,
} from "./ranking-shapes";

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
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return null;

  const unit = await serpKeywordRepo.findById(tracked.serpKeywordId);
  if (!unit) return null;

  const rankingRows = await serpRankingRepo.listBySerpKeywordIdInRange(
    unit.id,
    startDate,
    endDate,
  );

  const days = rankingRows.map((row) => {
    const items = toItems(row.items);
    return {
      date: row.date,
      rank: ownRankForDomain(items, domain),
      items,
      featureCount: toFeatures(row.features).length,
    };
  });

  // listByProject, not listCompetitorsWithSummary: the latter runs
  // latestSerpItemsByKeyword, a 90-day fan-out over every active keyword's
  // items JSON that snapshot.ts already pays once on this same page load.
  // Counting which tracked domains appear on a day needs none of its summary
  // data.
  const trackedCompetitors =
    await trackedCompetitorRepo.listByProject(projectId);

  const volumeRow = await serpKeywordRepo.findVolumeByUnit(
    unit.normalizedKeyword,
    unit.locationCode,
    unit.languageCode,
  );
  const volumeByMonth = monthlySearchesByMonth(volumeRow?.monthlySearches);

  const keywordQuery =
    await keywordTargetPageRepo.findKeywordQueryByProjectAndNormalizedQuery(
      projectId,
      unit.normalizedKeyword,
    );

  const clicksByDate = new Map<string, number>();
  if (keywordQuery) {
    // Scope the GSC lookup to this project's own properties only. gscDailyQuery
    // rows are keyed by projectGscPropertyId (not projectId), and matching by
    // query text alone would leak clicks from other tenants' properties that
    // happen to track the same query text.
    const propertyRows = await gscPropertyRepo.findByProjectIds([projectId]);
    const propertyIds = propertyRows.map((p) => p.id);

    if (propertyIds.length > 0) {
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
  }

  return buildRankHistoryPoints({
    days,
    clicksByDate,
    trackedCompetitors,
    volumeByMonth,
  });
}
