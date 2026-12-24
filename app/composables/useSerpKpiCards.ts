import type {
  RankingsSummary,
  SerpTrendResponse,
} from "~~/shared/types/serp-rankings";
import type { PerformanceChartMetric } from "~/utils/project-performance-chart";
import {
  formatInt,
  formatTrendChange,
  metricChangeTone,
} from "~/utils/prototype-format";
import {
  isCompleteTrendDay,
  lastCompleteDay,
} from "~~/shared/utils/complete-day";

export type SerpKpiCard = {
  key: string;
  label: string;
  value: string;
  /** null when the KPI has no daily series — the tile then renders without a checkbox. */
  metric: PerformanceChartMetric | null;
  change?: string;
  tone?: "default" | "success" | "danger" | "warning";
  caption?: string;
  info?: string;
};

/**
 * The ten SERP headline KPIs, shared by the SERP Übersicht and the rankings
 * list so the two pages can never drift apart on wording, formatting or
 * delta polarity.
 *
 * `avgPositionDelta` and `latestVisibilityDelta` are both current − previous,
 * but they read in opposite directions: a lower position is better, a higher
 * visibility is better. That is why only the position card passes
 * `lowerIsBetter` — applying it to the raw delta a second time anywhere
 * downstream re-inverts the tone, which has already shipped as a bug once.
 */
export function useSerpKpiCards(
  rankings: MaybeRefOrGetter<RankingsSummary>,
  trend: MaybeRefOrGetter<SerpTrendResponse>,
) {
  const { t } = useI18n();

  return computed<SerpKpiCard[]>(() => {
    const s = toValue(rankings);
    const w = toValue(trend).summary;
    const d = toValue(trend).deltas;
    // The day every figure of the page speaks for: the newest complete one.
    const day = lastCompleteDay(toValue(trend).trend, isCompleteTrendDay);
    const latestVisibility = day?.visibilityScore ?? null;
    const ofDay = (value: number | null | undefined) =>
      value == null ? "—" : formatInt(value);

    return [
      {
        key: "tracked",
        label: t("serp.rankings.kpiTracked"),
        value: formatInt(s.trackedCount),
        metric: null,
      },
      {
        key: "ranking",
        label: t("serp.rankings.kpiRankingCount"),
        value: ofDay(day?.rankingCount),
        metric: "rankingCount",
        change: formatTrendChange(d.rankingCountDelta),
        tone: metricChangeTone(d.rankingCountDelta ?? undefined),
      },
      {
        key: "avg",
        label: t("serp.rankings.kpiAvgPosition"),
        value: w.avgPosition === null ? "—" : w.avgPosition.toFixed(1),
        metric: "serpPosition",
        change: formatTrendChange(d.avgPositionDelta),
        tone: metricChangeTone(d.avgPositionDelta ?? undefined, {
          lowerIsBetter: true,
        }),
        caption: t("serp.rankings.kpiAvgPositionCoverage", {
          ranked: w.rankedCount,
          total: w.trackedCount,
        }),
      },
      {
        key: "top3",
        label: t("serp.rankings.kpiTop3"),
        value: ofDay(day?.top3),
        metric: "keywordsTop3",
      },
      {
        key: "top10",
        label: t("serp.rankings.kpiTop10"),
        value: ofDay(day?.top10),
        metric: "keywordsTop10",
      },
      {
        key: "pagesTop3",
        label: t("serp.rankings.kpiPagesTop3"),
        value: ofDay(day?.pagesTop3),
        metric: "pagesTop3",
      },
      {
        key: "pagesTop10",
        label: t("serp.rankings.kpiPagesTop10"),
        value: ofDay(day?.pagesTop10),
        metric: "pagesTop10",
      },
      {
        key: "visibility",
        label: t("serp.rankings.kpiVisibility"),
        value:
          latestVisibility === null ? "—" : `${latestVisibility.toFixed(1)}%`,
        metric: "visibilityScore",
        change: formatTrendChange(d.latestVisibilityDelta),
        tone: metricChangeTone(d.latestVisibilityDelta ?? undefined),
        info: t("serp.rankings.kpiVisibilityLatestDay"),
      },
      {
        key: "volatility",
        label: t("serp.rankings.kpiVolatility"),
        value: w.volatility === null ? "—" : w.volatility.toFixed(1),
        metric: null,
      },
      {
        key: "moved",
        label: t("serp.rankings.kpiMoved"),
        value: formatInt(s.improved + s.declined),
        metric: null,
        change: t("serp.overview.extras.moved", {
          up: formatInt(s.improved),
          down: formatInt(s.declined),
        }),
      },
    ];
  });
}
