import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as serpDayWithheldRepo from "#server/repositories/serp-day-withheld.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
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
import { completeOwnPositions, ownPositionDomain } from "./own-positions";
import {
  aggregateRankHistory,
  latestMonthlySearches,
  normalizeCompetition,
  toFeatures,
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
  // Wave 1: verify tracked keyword belongs to this project.
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return null;

  // Wave 2: load technical unit alongside single-query project lookups that
  // only depend on projectId and tracked.serpKeywordId.
  const [unit, propertyRows, spendLimitedDays] = await Promise.all([
    serpKeywordRepo.findById(tracked.serpKeywordId),
    gscPropertyRepo.findByProjectIds([projectId]),
    serpDayWithheldRepo.listDates(
      projectId,
      tracked.serpKeywordId,
      filters.startDate,
      filters.endDate,
    ),
  ]);
  if (!unit) return null;

  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);
  const positionDomain = ownPositionDomain(domain);

  // Wave 3: own-position SERP reads (no top-100 `items` or
  // `aiOverviewSections` JSONB) in parallel with keyword groups, search
  // volume, and GSC query match.
  const [latest, windowRows, comparisonRows, groups, volume, keywordQuery] =
    await Promise.all([
      serpOwnPositionRepo
        .findLatestWithFeatureItems(unit.id, positionDomain, projectId)
        .then((row) =>
          row
            ? completeOwnPositions([row], positionDomain, projectId).then(
                (completed) => completed[0],
              )
            : undefined,
        ),
      serpOwnPositionRepo
        .listRangeWithFeatureItems(
          [unit.id],
          positionDomain,
          filters.startDate,
          filters.endDate,
          projectId,
        )
        .then((rows) => completeOwnPositions(rows, positionDomain, projectId)),
      serpOwnPositionRepo
        .listRange(
          [unit.id],
          positionDomain,
          comparisonRange.startDate,
          comparisonRange.endDate,
          projectId,
        )
        .then((rows) => completeOwnPositions(rows, positionDomain, projectId)),
      loadTrackedKeywordGroupsWithRules(projectId),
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

  // Scope the GSC overlay to this project's own properties only. gscDailyQuery
  // rows are keyed by projectGscPropertyId (not projectId), and matching by
  // query text alone would leak clicks/position from other tenants' properties
  // that happen to track the same query text.
  const propertyIds = propertyRows.map((p) => p.id);

  // Wave 4: load measurement coverage in parallel with the two bounded 28-day
  // GSC trend queries when a matching GSC query and property exist.
  const [{ coverage }, gscTrend] = await Promise.all([
    loadCoverage(
      projectId,
      [unit.id],
      loadedDates[0] ?? filters.startDate,
      loadedDates.at(-1) ?? filters.endDate,
    ),
    keywordQuery && propertyIds.length > 0
      ? (() => {
          const todayIso = toIsoDate(now);
          const since28Iso = subtractDaysIso(now, 28);
          const since56Iso = subtractDaysIso(now, 56);
          const dayBeforeSince28Iso = subtractDaysIso(
            new Date(`${since28Iso}T00:00:00.000Z`),
            1,
          );
          return Promise.all([
            gscDailyQueryRepo.queryDetailTrendRows(
              propertyIds,
              since28Iso,
              todayIso,
              keywordQuery.query,
              "all",
            ),
            gscDailyQueryRepo.queryDetailTrendRows(
              propertyIds,
              since56Iso,
              dayBeforeSince28Iso,
              keywordQuery.query,
              "all",
            ),
          ]);
        })()
      : Promise.resolve(null),
  ]);

  // Best, worst, average and change speak of known days only: a list that
  // ended early without the page is not a day on which it was not found.
  const toHistoryRows = (
    rows: readonly {
      serpKeywordId: number;
      date: string;
      resultCount: number;
      seResultsCount: number | null;
      own: { rank: number | null };
    }[],
  ): RankHistoryRow[] =>
    rows.flatMap((row) => {
      const rank = row.own.rank;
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

  let gscAvgPosition: number | null = null;
  let gscClicks: number | null = null;
  let gscClicksChangePercent: number | null = null;
  if (gscTrend) {
    const [recentRows, priorRows] = gscTrend;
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

  const position = latest ? latest.own.rank : null;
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
