<script setup lang="ts">
import { layoutChartLabels } from "~~/shared/utils/chart-label-layout";

type SeriesPoint = {
  date: string;
  visibility: number;
  avgPosition: number | null;
  coverage: number;
};

type Series = { domain: string; own: boolean; points: SeriesPoint[] };

const props = defineProps<{
  series: Series[];
  metric: "visibility" | "avgPosition" | "coverage";
}>();

const VIEWBOX = {
  width: 1000,
  height: 210,
  left: 40,
  right: 800,
  top: 10,
  bottom: 190,
};

const inverted = computed(() => props.metric === "avgPosition");

const dates = computed(() => {
  const all = new Set<string>();
  for (const entry of props.series)
    for (const point of entry.points) all.add(point.date);
  return [...all].sort();
});

const valueOf = (point: SeriesPoint) =>
  props.metric === "visibility"
    ? point.visibility
    : props.metric === "coverage"
      ? point.coverage
      : point.avgPosition;

const bounds = computed(() => {
  const values: number[] = [];
  for (const entry of props.series)
    for (const point of entry.points) {
      const value = valueOf(point);
      if (value !== null) values.push(value);
    }
  if (values.length === 0) return { min: 0, max: 1 };
  const max = Math.max(...values);
  return { min: 0, max: max === 0 ? 1 : max };
});

const xFor = (date: string) => {
  const index = dates.value.indexOf(date);
  if (dates.value.length <= 1) return VIEWBOX.left;
  const span = VIEWBOX.right - VIEWBOX.left;
  return VIEWBOX.left + (index / (dates.value.length - 1)) * span;
};

const yFor = (value: number) => {
  const span = VIEWBOX.bottom - VIEWBOX.top;
  const ratio =
    (value - bounds.value.min) / (bounds.value.max - bounds.value.min || 1);
  // Average position reads better small, so the axis flips: 1 sits at the top.
  return inverted.value
    ? VIEWBOX.top + ratio * span
    : VIEWBOX.bottom - ratio * span;
};

/**
 * Competitors are greys stepped by rank, not a palette. One coloured line means
 * the eye finds the project instantly and then only has to watch which grey
 * line crosses it.
 */
const competitorStroke = (index: number) => {
  const shades = ["#8a8a8a", "#6f6f6f", "#5c5c5c", "#4d4d4d", "#414141"];
  return shades[Math.min(index, shades.length - 1)] as string;
};

const lines = computed(() =>
  props.series.map((entry, index) => {
    const drawable = entry.points.filter((point) => valueOf(point) !== null);
    const last = drawable.at(-1);
    const lastX = last ? xFor(last.date) : null;
    const lastY = last ? yFor(valueOf(last) as number) : null;
    return {
      domain: entry.domain,
      own: entry.own,
      stroke: entry.own ? undefined : competitorStroke(index),
      points: drawable
        .map((point) => `${xFor(point.date)},${yFor(valueOf(point) as number)}`)
        .join(" "),
      lastX,
      lastY,
      labelX: VIEWBOX.right + 12,
      labelY: last ? (lastY as number) + 3 : VIEWBOX.top,
      hasPoints: drawable.length > 0,
    };
  }),
);

const hasData = computed(() => lines.value.some((line) => line.hasPoints));

// A single-point series draws no polyline at all (a line needs two points),
// so without an explicit marker a domain with exactly one measurement is
// invisible on the chart — only its label floats to the right. Marking
// every line's latest point makes it visible regardless of history length,
// and reads as a normal "current value" marker once more days accumulate.
const endpoints = computed(() =>
  lines.value
    .filter((line) => line.hasPoints)
    .map((line) => ({
      domain: line.domain,
      own: line.own,
      stroke: line.stroke,
      x: line.lastX as number,
      y: line.lastY as number,
    })),
);

// Endpoint labels can tie (several domains at 0% visibility land on the
// same y) or cluster tightly; layoutChartLabels spaces them apart while
// guaranteeing every one stays inside the plotting area. See its own
// doc comment for why a naive one-directional push isn't safe here.
const labels = computed(() =>
  layoutChartLabels(
    lines.value
      .filter((line) => line.hasPoints)
      .map((line) => ({
        domain: line.domain,
        own: line.own,
        x: line.labelX,
        y: line.labelY,
      })),
    { top: VIEWBOX.top, bottom: VIEWBOX.bottom },
    13,
  ),
);
</script>

<template>
  <div class="prototype-card p-4">
    <p v-if="!hasData" class="py-10 text-center text-xs text-muted-foreground">
      {{ $t("serp.competitors.chart.noMeasurements") }}
    </p>
    <svg
      v-else
      :viewBox="`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`"
      class="w-full overflow-visible"
      role="img"
      :aria-label="$t('serp.competitors.chart.ariaLabel')"
    >
      <polyline
        v-for="line in lines"
        :key="line.domain"
        :points="line.points"
        fill="none"
        :stroke="line.stroke"
        :stroke-width="line.own ? 2.5 : 1.5"
        stroke-linejoin="round"
        stroke-linecap="round"
        :class="line.own ? 'stroke-[var(--primary)]' : ''"
        :data-own="line.own ? 'true' : 'false'"
      />
      <circle
        v-for="point in endpoints"
        :key="`${point.domain}-dot`"
        :cx="point.x"
        :cy="point.y"
        r="3"
        :fill="point.own ? 'var(--primary)' : point.stroke"
      />
      <text
        v-for="label in labels"
        :key="`${label.domain}-label`"
        :x="label.x"
        :y="label.y"
        class="text-[10.5px]"
        :fill="label.own ? 'var(--primary)' : 'var(--muted-foreground)'"
        :font-weight="label.own ? 700 : 400"
      >
        {{ label.domain }}
      </text>
    </svg>
  </div>
</template>
