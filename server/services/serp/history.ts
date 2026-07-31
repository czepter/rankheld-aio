import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import type { RankHistoryPoint } from "~~/shared/types/serp-rankings";
import { toIsoDate } from "./clock";
import { mergeRankAndClicksByDate, toItems } from "./ranking-shapes";

/**
 * Rank history for the chart: SERP is the backbone (every measured day gets a
 * point), GSC clicks are left-joined by date and left `null` (never 0) on days
 * GSC reported nothing — the chart must not interpolate across those gaps.
 * Relocated from server/utils/serp-keywords.ts's `getTrackedKeywordHistory`
 * (Task 5 of the sub-project 4 plan), database calls routed through
 * repositories.
 *
 * `queryDetailTrendRows` (gsc-daily-query.repo.ts) is reused for the click
 * lookup — its inclusive `[startDate, endDate]` reproduces the original's
 * unbounded `gte(sinceIso)` as `[sinceIso, today]`, equivalent at
 * day-granularity since no data exists beyond `now`.
 *
 * The `now` clock is threaded through (default `new Date()`) because `since`
 * is derived from it — the original computed it from a bare `new Date()`
 * inline.
 */
export async function getTrackedKeywordHistory(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
  days: number,
  now: Date = new Date(),
): Promise<RankHistoryPoint[] | null> {
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return null;

  const unit = await serpKeywordRepo.findById(tracked.serpKeywordId);
  if (!unit) return null;

  const since = new Date(now);
  since.setUTCDate(since.getUTCDate() - days);
  const sinceIso = toIsoDate(since);

  const rankingRows = await serpRankingRepo.listBySerpKeywordIdSinceDate(
    unit.id,
    sinceIso,
  );

  const rankDays = rankingRows.map((row) => ({
    date: row.date,
    rank: ownRankForDomain(toItems(row.items), domain),
  }));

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
      const todayIso = toIsoDate(now);
      const clickRows = await gscDailyQueryRepo.queryDetailTrendRows(
        propertyIds,
        sinceIso,
        todayIso,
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

  return mergeRankAndClicksByDate(rankDays, clicksByDate);
}
