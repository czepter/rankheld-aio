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
 * The nine SERP headline KPIs, shared by the SERP Übersicht and the rankings
 * list so the two pages can never drift apart on wording, formatting or
 * delta polarity.
 *
 * `avgPositionDelta` and `visibilityScoreDelta` are both current − previous,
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
        value: formatInt(s.rankingCount),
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
        value: formatInt(s.top3),
        metric: "keywordsTop3",
      },
      {
        key: "top10",
        label: t("serp.rankings.kpiTop10"),
        value: formatInt(s.top10),
        metric: "keywordsTop10",
      },
      {
        key: "pagesTop3",
        label: t("serp.rankings.kpiPagesTop3"),
        value: formatInt(s.pagesTop3),
        metric: "pagesTop3",
      },
      {
        key: "pagesTop10",
        label: t("serp.rankings.kpiPagesTop10"),
        value: formatInt(s.pagesTop10),
        metric: "pagesTop10",
      },
      {
        key: "visibility",
        label: t("serp.rankings.kpiVisibility"),
        value: `${w.visibilityScore.toFixed(1)}%`,
        metric: "visibilityScore",
        change: formatTrendChange(d.visibilityScoreDelta),
        tone: metricChangeTone(d.visibilityScoreDelta ?? undefined),
        info: w.visibilityWeighted
          ? t("serp.rankings.kpiVisibilityWeighted", {
              count: w.visibilityKeywordsWithVolume,
              total: w.trackedCount,
            })
          : t("serp.rankings.kpiVisibilityUnweighted"),
      },
      {
        key: "volatility",
        label: t("serp.rankings.kpiVolatility"),
        value: w.volatility === null ? "—" : w.volatility.toFixed(1),
        metric: null,
        caption: t("serp.rankings.kpiVolatilityCaption"),
      },
    ];
  });
}
