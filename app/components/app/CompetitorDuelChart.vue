<script setup lang="ts">
import { unknownRankLabel } from "~/utils/unknown-rank";
import type { DetailChartMetric } from "~/utils/detail-chart";
import { formatDecimal } from "~~/shared/utils/detail-format";
import { knownPosition } from "~/utils/detail-trend";
import type { NoteMark } from "~/utils/overview-notes";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";

type Side = {
  visibility: number | null;
  avgPosition: number | null;
  coverage: number | null;
};

const props = withDefaults(
  defineProps<{
    series: Array<{ date: string; own: Side; rival: Side }>;
    /** Why a side of a point has no figures (RANKH-160). */
    seriesGaps?: Array<{
      date: string;
      own: SerpGapReason[];
      rival: SerpGapReason[];
    }>;
    startDate: string;
    endDate: string;
    ownName: string;
    rivalName: string;
    /** Long ranges come bucketed by week. */
    weekly: boolean;
    keywordCount: number;
    marks: NoteMark[];
    loading?: boolean;
    /** False when the KPI tiles already switch every metric. */
    metricSwitch?: boolean;
  }>(),
  { loading: false, metricSwitch: true, seriesGaps: () => [] },
);

const metric = defineModel<string | null>("metric", { required: true });

const { t } = useI18n();

const percent = (value: number) => `${formatDecimal(value)} %`;

const metrics = computed<DetailChartMetric[]>(() => {
  /* The series runs over every tracked keyword, not only the shared ones. */
  const subtitle = t(
    props.weekly
      ? "detail.competitor.chartWeekly"
      : "detail.competitor.chartDaily",
    { count: props.keywordCount },
    props.keywordCount,
  );
  const lines = (value: (side: Side) => number | null) =>
    (
      [
        ["own", props.ownName, "blue"],
        ["rival", props.rivalName, "orange"],
      ] as const
    ).map(([key, name, color]) => ({
      key,
      name,
      color,
      own: key === "own",
      points: props.series.map((point) => ({
        date: point.date,
        value: value(point[key]),
      })),
      gaps: props.seriesGaps.flatMap((day) =>
        day[key].length > 0 ? [{ date: day.date, reasons: day[key] }] : [],
      ),
    }));
  const base = (key: "visibility" | "avgPosition" | "coverage") => ({
    key,
    label: t(`serp.competitors.chart.metric.${key}`),
    title: t("serp.competitors.detail.chartTitle"),
    subtitle,
    kind: "line" as const,
    bridgeGaps: true,
  });

  return [
    {
      ...base("visibility"),
      unknownText: unknownRankLabel(t),
      axis: "ratio",
      format: percent,
      series: lines((side) => side.visibility),
    },
    {
      ...base("avgPosition"),
      axis: "position",
      inverted: true,
      series: lines((side) => knownPosition(side.avgPosition)),
    },
    {
      ...base("coverage"),
      unknownText: unknownRankLabel(t),
      axis: "ratio",
      format: percent,
      series: lines((side) => side.coverage),
    },
  ];
});
</script>

<template>
  <AppDetailChartCard
    v-model:metric="metric"
    :metrics="metrics"
    :start-date="startDate"
    :end-date="endDate"
    :marks="marks"
    :loading="loading"
    :metric-switch="metricSwitch"
    :empty-text="$t('serp.competitors.chart.noMeasurements')"
  />
</template>
