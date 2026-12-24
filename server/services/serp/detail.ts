import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as serpDayWithheldRepo from "#server/repositories/serp-day-withheld.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import { isSerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";
import { subtractDaysIso, toIsoDate } from "./clock";
import { summarizeAiOverview } from "./ai-overview";
import { isPositionKnown } from "~~/shared/utils/serp-coverage";
import { summarizeCompareSites } from "./compare-sites";
import { loadCoverage } from "./coverage";
import {
  loadTrackedKeywordGroupsWithRules,
  resolveTrackedKeywordGroup,
} from "./group-resolve";
import {
  aggregateRankHistory,
  latestMonthlySearches,
  normalizeCompetition,
  toFeatures,
  toItems,
  type RankHistoryRow,
} from "./ranking-shapes";

/**
 * Detail aggregate for one tracked keyword: best/worst/avg rank over the
 * caller-selected `[startDate, endDate]` window (same date-range contract as
 * the rankings page — server/services/serp/trend.ts), a period-over-period
 * avgPositionDelta (same compare mechanism as GSC's KPI deltas —
 * server/utils/project-performance-kpi-deltas.ts's current-minus-previous
 * convention), plus a best-effort GSC overlay (matched by normalized keyword
 * text — no join table, since GSC coverage of a tracked keyword is
 * incidental, not guaranteed).
 *
 * `position`/`features`/`lastMeasuredAt` intentionally reflect the TRUE
 * latest measurement regardless of the selected window — "what's my rank
 * right now" shouldn't disappear because someone is looking at last month.
 *
 * The GSC "Realitäts-Check" overlay (gscAvgPosition/gscClicks) is a fixed
 * rolling 28-day comparison, deliberately independent of the page's own
 * date-range filter — it answers "how does GSC's own rolling view compare to
 * today's exact rank", not "GSC over the selected period".
 */
export async function getTrackedKeywordDetail(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
  filters: { startDate: string; endDate: string; compare: "previous" | "year" },
  now: Date = new Date(),
): Promise<KeywordRankingDetail | null> {
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return null;

  const unit = await serpKeywordRepo.findById(tracked.serpKeywordId);
  if (!unit) return null;

  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);

  const [latest, windowRows, comparisonRows, groups, spendLimitedDays] =
    await Promise.all([
      serpRankingRepo.findLatestBySerpKeywordId(unit.id, projectId),
      serpRankingRepo.listBySerpKeywordIdInRange(
        unit.id,
        filters.startDate,
        filters.endDate,
        projectId,
      ),
      serpRankingRepo.listBySerpKeywordIdInRange(
        unit.id,
        comparisonRange.startDate,
        comparisonRange.endDate,
        projectId,
      ),
      loadTrackedKeywordGroupsWithRules(projectId),
      serpDayWithheldRepo.listDates(
        projectId,
        unit.id,
        filters.startDate,
        filters.endDate,
      ),
    ]);

  // Same resolution `listTrackedKeywordDtos` (./list.ts) uses for the listing
  // DTO's groupId/groupName/groupIsManual — kept in ./group-resolve to avoid a
  // cycle between this module and ./list.ts.
  const resolvedGroup = resolveTrackedKeywordGroup(
    tracked.normalizedKeyword,
    tracked.groupId,
    groups,
  );

  const loadedDates = [
    ...comparisonRows,
    ...windowRows,
    ...(latest ? [latest] : []),
  ]
    .map((row) => row.date)
    .sort();
  const { coverage } = await loadCoverage(
    projectId,
    [unit.id],
    loadedDates[0] ?? filters.startDate,
    loadedDates.at(-1) ?? filters.endDate,
  );
  // Best, worst, average and change speak of known days only: a list that
  // ended early without the page is not a day on which it was not found.
  const toHistoryRows = (rows: typeof windowRows): RankHistoryRow[] =>
    rows.flatMap((row) => {
      const rank = ownRankForDomain(toItems(row.items), domain);
      return isPositionKnown(rank, coverage(row))
        ? [{ date: row.date, rank }]
        : [];
    });

  const agg = aggregateRankHistory(toHistoryRows(windowRows));
  const comparisonAgg = aggregateRankHistory(toHistoryRows(comparisonRows));
  const avgPositionDelta =
    agg.avgPosition !== null && comparisonAgg.avgPosition !== null
      ? Math.round((agg.avgPosition - comparisonAgg.avgPosition) * 10) / 10
      : null;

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

  const position = latest
    ? ownRankForDomain(toItems(latest.items), domain)
    : null;
  const latestCoverage = latest ? coverage(latest) : null;

  return {
    id: tracked.cuid,
    keyword: tracked.keyword,
    spendLimitedDays,
    device: (unit.device === "mobile"
      ? "mobile"
      : "desktop") as SerpKeywordDevice,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    targetPageUrl: tracked.targetPageUrl ?? null,
    active: tracked.active,
    groupId: resolvedGroup?.cuid ?? null,
    groupName: resolvedGroup?.name ?? null,
    // Manual pin takes priority in resolveTrackedKeywordGroup, so a non-null
    // resolvedGroup while tracked.groupId is set is always the pinned group
    // (not a rule match) — unless the pinned group itself was deleted, in
    // which case resolvedGroup is null and this correctly reports "not
    // manual". Mirrors list.ts's listTrackedKeywordDtos exactly.
    groupIsManual: tracked.groupId !== null && resolvedGroup !== null,
    fetchFrequency: isSerpFetchFrequency(tracked.fetchFrequency)
      ? tracked.fetchFrequency
      : "medium",
    position,
    positionUnknown:
      latestCoverage !== null && !isPositionKnown(position, latestCoverage),
    checkedDepth: latestCoverage?.checkedDepth ?? null,
    bestPosition: agg.bestPosition,
    bestPositionDate: agg.bestPositionDate,
    worstPosition: agg.worstPosition,
    worstPositionDate: agg.worstPositionDate,
    avgPosition: agg.avgPosition,
    avgPositionDelta,
    measuredDays: agg.measuredDays,
    foundDays: agg.foundDays,
    change: agg.change,
    features: latest ? toFeatures(latest.features) : [],
    searchVolume: volume?.searchVolume ?? null,
    cpc: volume?.cpc ?? null,
    lowTopOfPageBid: volume?.lowTopOfPageBid ?? null,
    highTopOfPageBid: volume?.highTopOfPageBid ?? null,
    competitionIndex: volume?.competitionIndex ?? null,
    competition: normalizeCompetition(volume?.competition),
    monthlySearches: latestMonthlySearches(volume?.monthlySearches),
    gscAvgPosition,
    gscClicks,
    gscClicksChangePercent,
    lastMeasuredAt: latest ? latest.fetchedAt.toISOString() : null,
    pending: !latest,
    compareSites: summarizeCompareSites(windowRows, latest, domain),
    aiOverview: summarizeAiOverview(windowRows, domain),
  };
}
