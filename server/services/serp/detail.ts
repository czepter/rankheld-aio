import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import { isSerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";
import { subtractDaysIso, toIsoDate } from "./clock";
import {
  aggregateRankHistory,
  toFeatures,
  toItems,
  type RankHistoryRow,
} from "./ranking-shapes";

/**
 * Detail aggregate for one tracked keyword: rank stats over the last 90 days
 * plus a best-effort GSC overlay (matched by normalized keyword text — no join
 * table, since GSC coverage of a tracked keyword is incidental, not
 * guaranteed). Relocated from server/utils/serp-keywords.ts's
 * `getTrackedKeywordDetail` (Task 5 of the sub-project 4 plan).
 *
 * The GSC-overlay reads reuse gsc-daily-query.repo.ts's `queryDetailTrendRows`
 * and keyword-target-page.repo.ts's
 * `findKeywordQueryByProjectAndNormalizedQuery` (both already built for
 * server/services/performance) rather than adding near-duplicate repository
 * methods — see Task 3's plan note. `queryDetailTrendRows` takes an inclusive
 * `[startDate, endDate]`, so the original's unbounded `gte(since28)` becomes
 * `[since28, today]` and the original's exclusive `< since28` becomes
 * `[since56, since28 - 1 day]`; both are equivalent at day-granularity string
 * comparison since no data exists beyond `now`.
 *
 * The `now` clock is threaded through (default `new Date()`) because the
 * GSC-overlay windows (`since28`/`since56`) are derived from it — the
 * original computed them from a bare `new Date()` inline.
 */
export async function getTrackedKeywordDetail(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
  now: Date = new Date(),
): Promise<KeywordRankingDetail | null> {
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return null;

  const unit = await serpKeywordRepo.findById(tracked.serpKeywordId);
  if (!unit) return null;

  const rankingRows = await serpRankingRepo.listRecentBySerpKeywordId(
    unit.id,
    90,
  );

  const historyRows: RankHistoryRow[] = rankingRows.map((row) => ({
    date: row.date,
    rank: ownRankForDomain(toItems(row.items), domain),
  }));
  const agg = aggregateRankHistory(historyRows);
  const latest = rankingRows[0];

  const volume = await serpKeywordRepo.findVolumeByUnit(
    unit.normalizedKeyword,
    unit.locationCode,
    unit.languageCode,
  );

  // Best-effort GSC overlay: match by normalized keyword text within this project.
  const keywordQuery =
    await keywordTargetPageRepo.findKeywordQueryByProjectAndNormalizedQuery(
      projectId,
      unit.normalizedKeyword,
    );

  let gscAvgPosition: number | null = null;
  let gscClicks: number | null = null;
  let gscClicksChangePercent: number | null = null;
  if (keywordQuery) {
    // Scope the GSC overlay to this project's own properties only. gscDailyQuery
    // rows are keyed by projectGscPropertyId (not projectId), and matching by
    // query text alone would leak clicks/position from other tenants' properties
    // that happen to track the same query text.
    const propertyRows = await gscPropertyRepo.findByProjectIds([projectId]);
    const propertyIds = propertyRows.map((p) => p.id);

    if (propertyIds.length > 0) {
      const todayIso = toIsoDate(now);
      const since28Iso = subtractDaysIso(now, 28);
      const since56Iso = subtractDaysIso(now, 56);
      const dayBeforeSince28Iso = subtractDaysIso(
        new Date(`${since28Iso}T00:00:00.000Z`),
        1,
      );

      const recentRows = await gscDailyQueryRepo.queryDetailTrendRows(
        propertyIds,
        since28Iso,
        todayIso,
        keywordQuery.query,
        "all",
      );
      const priorRows = await gscDailyQueryRepo.queryDetailTrendRows(
        propertyIds,
        since56Iso,
        dayBeforeSince28Iso,
        keywordQuery.query,
        "all",
      );

      if (recentRows.length > 0) {
        gscClicks = recentRows.reduce((sum, r) => sum + r.clicks, 0);
        const weightedPosition = recentRows.reduce(
          (sum, r) => sum + r.position * Math.max(r.impressions, 1),
          0,
        );
        const totalImpressions = recentRows.reduce(
          (sum, r) => sum + Math.max(r.impressions, 1),
          0,
        );
        gscAvgPosition =
          Math.round((weightedPosition / totalImpressions) * 100) / 100;
      }
      const priorClicks = priorRows.reduce((sum, r) => sum + r.clicks, 0);
      if (priorClicks > 0 && gscClicks !== null) {
        gscClicksChangePercent =
          Math.round(((gscClicks - priorClicks) / priorClicks) * 1000) / 10;
      }
    }
  }

  return {
    id: tracked.cuid,
    keyword: tracked.keyword,
    device: (unit.device === "mobile" ? "mobile" : "desktop") as SerpKeywordDevice,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    targetPageUrl: tracked.targetPageUrl ?? null,
    active: tracked.active,
    fetchFrequency: isSerpFetchFrequency(tracked.fetchFrequency)
      ? tracked.fetchFrequency
      : "medium",
    position: agg.current,
    bestPosition: agg.bestPosition,
    worstPosition: agg.worstPosition,
    avgPosition: agg.avgPosition,
    change: agg.change,
    features: latest ? toFeatures(latest.features) : [],
    searchVolume: volume?.searchVolume ?? null,
    gscAvgPosition,
    gscClicks,
    gscClicksChangePercent,
    lastMeasuredAt: latest ? latest.fetchedAt.toISOString() : null,
    pending: !latest,
  };
}
