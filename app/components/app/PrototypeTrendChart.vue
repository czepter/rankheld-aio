<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import {
  buildPerformanceChartBars,
  buildPerformanceChartPoints,
  buildPerformanceChartXAxisTicks,
  buildPerformanceChartYAxisTicks,
  DEFAULT_SELECTED_PERFORMANCE_METRICS,
  getPerformanceTrendMetricValue,
  normalizePerformanceMetrics,
  PERFORMANCE_CHART_METRICS,
  resolvePerformanceChartWidth,
  type PerformanceChartMetric,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";

const props = withDefaults(
  defineProps<{
    trend?: readonly PerformanceTrendPoint[];
    dateRange?: { start: string; end: string };
    dateRangeLabel?: string;
    selectedMetrics?: readonly PerformanceChartMetric[];
  }>(),
  {
    trend: () => [],
    dateRangeLabel: "1. Mrz - 28. Mai 2025",
    selectedMetrics: () => [...DEFAULT_SELECTED_PERFORMANCE_METRICS],
  },
);

const fallbackClicks = [
  112, 116, 109, 121, 118, 126, 132, 124, 139, 133, 146, 141, 152, 148, 158,
  151, 164, 160, 172, 166, 178, 171, 184, 179, 191, 185, 197, 190, 204, 197,
  211, 204, 218, 209, 224, 216, 231, 222, 238, 229, 244, 236, 251, 242, 258,
  247, 265, 255, 272, 260,
];
const fallbackWidth = 920;
const height = 260;
const padding = 54;
const chartTop = 42;
const chartBottom = height - 30;
const yTickCount: number = 5;
const xAxisLabelY = height - 6;
const xTickCount = 8;
const chartContainerRef = ref<HTMLElement | null>(null);
const { width: chartContainerWidth } = useElementSize(chartContainerRef);
const chartWidth = computed(() =>
  resolvePerformanceChartWidth(chartContainerWidth.value, fallbackWidth),
);

const fallbackTrend = computed<PerformanceTrendPoint[]>(() =>
  fallbackClicks.map((clicks, index) => {
    const impressions = Math.round(clicks * 68 + (index % 7) * 120);

    return {
      date: "",
      clicks,
      impressions,
      ctr: impressions > 0 ? clicks / impressions : 0,
      position: 28 - Math.sin(index / 6) * 6 - (index % 5) * 0.6,
    };
  }),
);

const chartTrend = computed(() =>
  props.trend.length > 0 ? props.trend : fallbackTrend.value,
);

const activeMetricKeys = computed(() =>
  normalizePerformanceMetrics(props.selectedMetrics),
);

const activeMetricDefinitions = computed(() =>
  PERFORMANCE_CHART_METRICS.filter((metric) =>
    activeMetricKeys.value.includes(metric.key),
  ),
);

const monthFormatter = new Intl.DateTimeFormat("de-DE", { month: "short" });

function monthLabel(value?: string) {
  if (!value) return "";

  const date = new Date(`${value}T00:00:00.000Z`);

  return Number.isNaN(date.getTime())
    ? ""
    : monthFormatter.format(date).replace(".", "");
}

const axisLabels = computed(() => {
  if (props.trend.length === 0) return ["Mär", "Apr", "Mai"];

  const middleIndex = Math.floor((props.trend.length - 1) / 2);

  return [
    monthLabel(props.trend[0]?.date),
    monthLabel(props.trend[middleIndex]?.date),
    monthLabel(props.trend[props.trend.length - 1]?.date),
  ];
});

function buildDateRangeTickTrend(range: { start: string; end: string }) {
  const start = new Date(`${range.start}T00:00:00.000Z`);
  const end = new Date(`${range.end}T00:00:00.000Z`);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return [];
  }

  const tickCount = Math.min(
    xTickCount,
    Math.max(2, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1),
  );

  return Array.from({ length: tickCount }, (_, index) => {
    const ratio = tickCount === 1 ? 0 : index / (tickCount - 1);
    const date = new Date(
      start.getTime() + (end.getTime() - start.getTime()) * ratio,
    );

    return {
      date: date.toISOString().slice(0, 10),
      clicks: 0,
    };
  });
}

const yTickPositions = computed(() =>
  Array.from({ length: yTickCount }, (_, index) => {
    const ratio = yTickCount === 1 ? 0 : index / (yTickCount - 1);
    return chartTop + ratio * (chartBottom - chartTop);
  }),
);

const barWidth = computed(() => {
  const count = chartTrend.value.length;
  const step =
    count > 1
      ? (chartWidth.value - padding * 2) / (count - 1)
      : chartWidth.value;
  return Math.max(2, Math.min(step * 0.6, 16));
});

const series = computed(() =>
  activeMetricDefinitions.value
    .map((metric) => {
      const values = chartTrend.value.map((point) =>
        getPerformanceTrendMetricValue(point, metric.key),
      );
      const inverted = metric.key === "position";
      const isBar = metric.chartType === "bar";

      return {
        ...metric,
        inverted,
        isBar,
        values,
        points: isBar
          ? ""
          : buildPerformanceChartPoints(values, {
              width: chartWidth.value,
              padding,
              top: chartTop,
              bottom: chartBottom,
              inverted,
            }),
        bars: isBar
          ? buildPerformanceChartBars(values, {
              width: chartWidth.value,
              padding,
              top: chartTop,
              bottom: chartBottom,
            }).filter(
              (bar): bar is { x: number; y: number; height: number } =>
                bar !== null,
            )
          : [],
        yAxisTicks: buildPerformanceChartYAxisTicks(values, {
          inverted,
          tickCount: yTickCount,
        }),
      };
    })
    .filter(
      (metricSeries) =>
        metricSeries.points.length > 0 || metricSeries.bars.length > 0,
    ),
);

const xAxisTicks = computed(() => {
  if (props.dateRange) {
    return buildPerformanceChartXAxisTicks(
      buildDateRangeTickTrend(props.dateRange),
      {
        width: chartWidth.value,
        padding,
        maxTicks: xTickCount,
      },
    );
  }

  const dateTicks = buildPerformanceChartXAxisTicks(chartTrend.value, {
    width: chartWidth.value,
    padding,
    maxTicks: xTickCount,
  });

  if (dateTicks.length > 0) return dateTicks;

  return [
    { label: axisLabels.value[0], x: padding },
    { label: axisLabels.value[1], x: chartWidth.value / 2 },
    { label: axisLabels.value[2], x: chartWidth.value - padding },
  ].filter((tick) => tick.label);
});

function yAxisRows(labels: readonly string[]) {
  if (labels.length === 1) {
    return [
      {
        label: labels[0]!,
        y: chartTop + (chartBottom - chartTop) / 2,
      },
    ];
  }

  return labels.map((label, index) => ({
    label,
    y: yTickPositions.value[index] ?? chartTop,
  }));
}

const primaryYAxisTicks = computed(() =>
  yAxisRows(series.value[0]?.yAxisTicks ?? []),
);

const secondaryYAxisTicks = computed(() =>
  yAxisRows(series.value[1]?.yAxisTicks ?? []),
);

const chartTitle = computed(() =>
  activeMetricDefinitions.value.length === 1
    ? activeMetricDefinitions.value[0]!.label
    : "Performance",
);

const primaryAxisLabel = computed(() => series.value[0]?.chartLabel ?? "");
const secondaryAxisLabel = computed(() => series.value[1]?.chartLabel ?? "");

const hasSecondaryAxis = computed(
  () =>
    secondaryAxisLabel.value.length > 0 &&
    secondaryAxisLabel.value !== primaryAxisLabel.value,
);

const hasSeveralSeries = computed(() => series.value.length > 1);
const hasVisibleSeries = computed(() => series.value.length > 0);

const strokeOpacity = computed(() => (hasSeveralSeries.value ? 0.95 : 1));

const axisColor = (index: number) =>
  series.value[index]?.color ?? "currentColor";

const axisStyle = (index: number) => ({ fill: axisColor(index) });

const lineStyle = (color: string) => ({
  filter: `drop-shadow(0 0 3px ${color}44)`,
});

const xTickAnchor = (x: number) => {
  if (x <= padding + 1) return "start";
  if (x >= chartWidth.value - padding - 1) return "end";
  return "middle";
};

const annotationX = computed(() => Math.max(padding, chartWidth.value * 0.7));
const annotationVisible = ref(false);
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <div
      class="flex items-center justify-between border-b border-border px-4 py-3"
    >
      <h2 class="text-sm font-semibold">{{ chartTitle }}</h2>
      <div class="flex items-center gap-2 text-xs text-muted-foreground">
        <span>{{ props.dateRangeLabel }}</span>
        <Button
          variant="outline"
          size="sm"
          class="h-7 text-xs"
          :aria-pressed="annotationVisible"
          @click="annotationVisible = !annotationVisible"
        >
          <Icon name="lucide:plus" class="size-3" aria-hidden="true" />
          {{ annotationVisible ? "Ausblenden" : "Annotation" }}
        </Button>
      </div>
    </div>
    <div ref="chartContainerRef" class="px-5 pb-2 pt-5">
      <svg
        class="h-[260px] w-full"
        :viewBox="`0 0 ${chartWidth} ${height}`"
        role="img"
        aria-label="Trend chart"
      >
        <text
          :x="padding"
          y="20"
          class="text-[11px] font-medium"
          :style="axisStyle(0)"
        >
          {{ primaryAxisLabel }}
        </text>
        <text
          v-if="hasSecondaryAxis"
          :x="chartWidth - padding"
          y="20"
          text-anchor="end"
          class="text-[11px] font-medium"
          :style="axisStyle(1)"
        >
          {{ secondaryAxisLabel }}
        </text>
        <g v-for="(y, index) in yTickPositions" :key="y">
          <line
            :x1="padding"
            :x2="chartWidth - padding"
            :y1="y"
            :y2="y"
            stroke="currentColor"
            class="text-border"
            stroke-width="1"
          />
          <text
            v-if="primaryYAxisTicks[index]"
            :x="padding - 8"
            :y="primaryYAxisTicks[index]!.y + 4"
            text-anchor="end"
            class="font-mono text-[10px] text-muted-foreground"
            fill="currentColor"
          >
            {{ primaryYAxisTicks[index]!.label }}
          </text>
          <text
            v-if="hasSecondaryAxis && secondaryYAxisTicks[index]"
            :x="chartWidth - padding + 8"
            :y="secondaryYAxisTicks[index]!.y + 4"
            text-anchor="start"
            class="font-mono text-[10px] text-muted-foreground"
            fill="currentColor"
          >
            {{ secondaryYAxisTicks[index]!.label }}
          </text>
        </g>
        <template
          v-for="metricSeries in series"
          :key="`bars-${metricSeries.key}`"
        >
          <rect
            v-for="(bar, barIndex) in metricSeries.bars"
            :key="`${metricSeries.key}-${barIndex}`"
            :x="bar.x - barWidth / 2"
            :y="bar.y"
            :width="barWidth"
            :height="bar.height"
            rx="1.5"
            :fill="metricSeries.color"
            fill-opacity="0.75"
          />
        </template>
        <polyline
          v-for="metricSeries in series"
          v-show="metricSeries.points.length > 0"
          :key="metricSeries.key"
          :points="metricSeries.points"
          fill="none"
          :stroke="metricSeries.color"
          :stroke-opacity="strokeOpacity"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2.4"
          :style="lineStyle(metricSeries.color)"
        />
        <text
          v-if="!hasVisibleSeries"
          :x="chartWidth / 2"
          :y="chartTop + (chartBottom - chartTop) / 2"
          text-anchor="middle"
          class="text-[12px] text-muted-foreground"
          fill="currentColor"
        >
          Keine Verlaufsdaten für diese Metrik
        </text>
        <g v-if="annotationVisible">
          <line
            :x1="annotationX"
            :x2="annotationX"
            :y1="chartTop"
            :y2="chartBottom"
            stroke="currentColor"
            stroke-dasharray="4 5"
            stroke-width="1.5"
            class="text-primary"
          />
          <text
            :x="annotationX + 10"
            y="52"
            fill="currentColor"
            class="text-[11px] text-muted-foreground"
          >
            Sync
          </text>
        </g>
        <text
          v-for="tick in xAxisTicks"
          :key="`${tick.label}-${tick.x}`"
          :x="tick.x"
          :y="xAxisLabelY"
          :text-anchor="xTickAnchor(tick.x)"
          class="font-mono text-[10px] text-muted-foreground"
          fill="currentColor"
        >
          {{ tick.label }}
        </text>
      </svg>
    </div>
  </div>
</template>
