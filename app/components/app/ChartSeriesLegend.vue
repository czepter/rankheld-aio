<script setup lang="ts">
import { seriesInk } from "~/utils/series-ink";
import {
  getPerformanceMetricDefinition,
  getPerformanceTrendMetricValue,
  type PerformanceChartMetric,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";

const props = defineProps<{
  metrics: readonly PerformanceChartMetric[];
  trend: readonly PerformanceTrendPoint[];
  /** Appended after the chips, e.g. an axis-direction note. */
  note?: string;
}>();

const numberFormatter = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 1,
});

/**
 * AppPrototypeTrendChart draws a labelled axis for its first two series only
 * — and it drops series that have no finite value in the window before
 * assigning those axes. So the chips marked L/R here are the first two
 * metrics that actually carry data, not simply metrics[0] and metrics[1].
 * Every further series is drawn against its own hidden domain, which is
 * exactly why its value has to be readable from this legend.
 */
const entries = computed(() => {
  const withData = new Set<PerformanceChartMetric>();

  for (const metric of props.metrics) {
    const hasValue = props.trend.some(
      (point) => getPerformanceTrendMetricValue(point, metric) !== null,
    );
    if (hasValue) withData.add(metric);
  }

  const axisOrder = props.metrics.filter((metric) => withData.has(metric));

  return props.metrics.map((metric) => {
    const definition = getPerformanceMetricDefinition(metric);
    const axisIndex = axisOrder.indexOf(metric);

    let latest: number | null = null;
    for (let index = props.trend.length - 1; index >= 0; index -= 1) {
      const value = getPerformanceTrendMetricValue(props.trend[index]!, metric);
      if (value !== null) {
        latest = value;
        break;
      }
    }

    return {
      metric,
      label: definition.chartLabel,
      color: definition.color,
      value: latest === null ? "—" : numberFormatter.format(latest),
      axis: axisIndex === 0 ? "L" : axisIndex === 1 ? "R" : null,
    };
  });
});
</script>

<template>
  <div
    v-if="entries.length"
    class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5"
  >
    <span
      v-for="entry in entries"
      :key="entry.metric"
      class="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/40 px-2.5 py-1"
    >
      <span
        class="size-[7px] rounded-full"
        :style="{ backgroundColor: entry.color }"
        aria-hidden="true"
      />
      <span class="text-xs text-muted-foreground">{{ entry.label }}</span>
      <span class="tabular-nums text-xs font-semibold">{{ entry.value }}</span>
      <span
        v-if="entry.axis"
        class="inline-flex size-3.5 items-center justify-center rounded-sm tabular-nums text-[9px] font-bold"
        :style="{
          border: `1px solid ${entry.color}66`,
          backgroundColor: `${entry.color}1f`,
          color: seriesInk(entry.color),
        }"
        :title="`Achse ${entry.axis}`"
        >{{ entry.axis }}</span
      >
    </span>
    <span v-if="note" class="ml-1 text-[11px] text-muted-foreground">{{
      note
    }}</span>
  </div>
</template>
