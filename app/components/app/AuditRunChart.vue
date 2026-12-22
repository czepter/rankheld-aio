<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import { scoreTicks, type HistoryChart } from "~/utils/audit-overview";
import {
  axisTicks,
  barPath,
  countTicks,
  fittingTicks,
  lineSegments,
  nudgeLabels,
  RH_SERIES_COLOR,
  scaleY,
} from "~/utils/rh-chart";

/* The values of the audit runs, oldest left: a line per series, or bars
   stacked or side by side per run. The runs are categories, not days, so a weekly audit is not
   spread over empty days. */
const props = withDefaults(
  defineProps<{ chart: HistoryChart; showTitle?: boolean }>(),
  { showTitle: true },
);
const height = 220;

const frame = ref<HTMLElement | null>(null);
/* The initial width is what the server renders with. */
const { width } = useElementSize(frame, { width: 520, height: 0 });

const top = 12;
const bottom = 28;
const right = 46;

const categories = computed(() =>
  props.chart.runs.map((run, index) => {
    const values = props.chart.series.map((line) => line.values[index] ?? null);
    const known = values.some((value) => value !== null);
    return {
      key: run.key,
      label: run.label,
      values: known ? values.map((value) => value ?? 0) : null,
      text: known
        ? `${run.label}: ${props.chart.series
            .flatMap((line, at) =>
              values[at] === null
                ? []
                : [`${line.label} ${line.format(values[at]!)}`],
            )
            .join(", ")}`
        : `${run.label}: –`,
    };
  }),
);

const series = computed(() =>
  props.chart.series.map((line) => ({ key: line.key, color: line.color })),
);

const legend = computed(() =>
  props.chart.series.map((line) => ({
    key: line.key,
    label: line.label,
    color: RH_SERIES_COLOR[line.color],
  })),
);

const summary = computed(() => props.chart.title);

/** With this many runs or fewer every point carries its number. */
const LABEL_ALL = 6;

const geometry = computed(() => {
  const all = props.chart.series.flatMap((line) =>
    line.values.flatMap((value) => (value === null ? [] : [value])),
  );
  const grouped = props.chart.kind === "group";
  const ticks = grouped
    ? countTicks(Math.max(0, ...all))
    : props.chart.domain
      ? scoreTicks(all, props.chart.domain)
      : axisTicks(all, all.every(Number.isInteger) ? "count" : "ratio");
  const format = props.chart.series[0]?.format ?? String;
  const left = Math.max(
    34,
    14 + 7 * Math.max(...ticks.map((tick) => format(tick).length)),
  );
  const plot = { top, height: height - top - bottom };
  const plotWidth = Math.max(width.value - left - right, 1);
  const step = plotWidth / Math.max(props.chart.runs.length, 1);
  const domain = { min: ticks[0]!, max: ticks.at(-1)! };
  const x = (index: number) => left + (index + 0.5) * step;
  const y = (value: number) => scaleY(value, domain, plot);

  const lines = props.chart.series.map((line) => {
    const placed = line.values.map((value, index) => ({
      value,
      x: x(index),
      label: props.chart.runs[index]!.label,
    }));
    const segments = lineSegments(placed).map((run) =>
      run.map((point) => ({
        x: point.x,
        y: y(point.value),
        text: `${line.label}, ${point.label}: ${line.format(point.value)}`,
      })),
    );
    const last = lineSegments(placed).at(-1)?.at(-1);
    return {
      key: line.key,
      color: RH_SERIES_COLOR[line.color],
      segments,
      end: last
        ? { x: last.x, y: y(last.value), value: line.format(last.value) }
        : null,
    };
  });

  const ended = lines.flatMap((line) =>
    line.end ? [{ ...line, end: line.end }] : [],
  );
  const labelY = nudgeLabels(
    ended.map((line) => line.end.y),
    14,
    { min: plot.top, max: plot.top + plot.height },
  );

  /* Few runs: every point has its number, apart from its column neighbours. */
  const everyPoint = !grouped && props.chart.runs.length <= LABEL_ALL;
  const pointLabels = everyPoint
    ? props.chart.runs.flatMap((_, index) => {
        const column = props.chart.series.flatMap((line) => {
          const value = line.values[index] ?? null;
          return value === null
            ? []
            : [
                {
                  key: `${line.key}-${index}`,
                  color: RH_SERIES_COLOR[line.color],
                  x: x(index),
                  y: y(value),
                  text: line.format(value),
                },
              ];
        });
        const placed = nudgeLabels(
          column.map((point) => point.y - 9),
          14,
          { min: plot.top + 4, max: plot.top + plot.height },
        );
        return column.map((point, at) => ({ ...point, y: placed[at]! }));
      })
    : [];

  /* Bars side by side, one group per run. */
  const slots = props.chart.series.length;
  const groupWidth = Math.min(step * 0.72, 18 * slots + 6 * (slots - 1));
  const barWidth = Math.max((groupWidth - 4 * (slots - 1)) / slots, 2);
  const base = y(domain.min);
  const bars = grouped
    ? props.chart.runs.flatMap((run, index) =>
        props.chart.series.flatMap((line, at) => {
          const value = line.values[index] ?? null;
          if (value === null) return [];
          const top = y(value);
          return [
            {
              key: `${line.key}-${run.key}`,
              color: RH_SERIES_COLOR[line.color],
              x: x(index) - groupWidth / 2 + at * (barWidth + 4),
              y: top,
              width: barWidth,
              path: barPath({
                x: x(index) - groupWidth / 2 + at * (barWidth + 4),
                width: barWidth,
                base: Math.max(base, top),
                tip: top,
              }),
              label: line.format(value),
              text: `${line.label}, ${run.label}: ${line.format(value)}`,
            },
          ];
        }),
      )
    : [];

  return {
    left,
    plot,
    plotWidth,
    lines,
    labels:
      everyPoint || grouped
        ? []
        : ended.map((line, index) => ({ ...line, labelY: labelY[index]! })),
    pointLabels,
    bars,
    grid: ticks.map((tick) => ({ label: format(tick), y: y(tick) })),
    xTicks: fittingTicks(props.chart.runs.length, step, 52).map((index) => ({
      x: x(index),
      label: props.chart.runs[index]!.label,
    })),
  };
});
</script>

<template>
  <div class="min-w-0">
    <AppAuditPanelCaption
      :title="showTitle ? chart.title : ''"
      :legend="legend"
    />

    <RhStackedBarChart
      v-if="chart.kind === 'stack'"
      :categories="categories"
      :series="series"
      :summary="summary"
      :height="height"
    />

    <div v-else ref="frame" class="w-full min-w-0" data-run-chart>
      <svg
        width="100%"
        :height="height"
        :viewBox="`0 0 ${width} ${height}`"
        class="block overflow-visible text-[12px]"
        role="img"
        :aria-label="summary"
      >
        <g v-for="line in geometry.grid" :key="line.y">
          <line
            :x1="geometry.left"
            :x2="geometry.left + geometry.plotWidth"
            :y1="line.y"
            :y2="line.y"
            stroke="var(--grid)"
          />
          <text
            :x="geometry.left - 10"
            :y="line.y + 4"
            text-anchor="end"
            fill="var(--rh-muted)"
          >
            {{ line.label }}
          </text>
        </g>
        <text
          v-for="tick in geometry.xTicks"
          :key="tick.x"
          :x="tick.x"
          :y="height - 6"
          text-anchor="middle"
          fill="var(--rh-muted)"
        >
          {{ tick.label }}
        </text>
        <g v-for="bar in geometry.bars" :key="bar.key">
          <path :d="bar.path" :fill="bar.color">
            <title>{{ bar.text }}</title>
          </path>
          <text
            :x="bar.x + bar.width / 2"
            :y="bar.y - 5"
            text-anchor="middle"
            class="font-semibold"
            :fill="bar.color"
          >
            {{ bar.label }}
          </text>
        </g>
        <g
          v-for="line in chart.kind === 'group' ? [] : geometry.lines"
          :key="line.key"
        >
          <template v-for="(part, index) in line.segments" :key="index">
            <polyline
              v-if="part.length > 1"
              :points="part.map((point) => `${point.x},${point.y}`).join(' ')"
              fill="none"
              :stroke="line.color"
              stroke-width="1.8"
              stroke-linejoin="round"
              stroke-linecap="round"
            />
            <circle
              v-for="point in part"
              :key="point.x"
              :cx="point.x"
              :cy="point.y"
              r="3.6"
              :fill="line.color"
            >
              <title>{{ point.text }}</title>
            </circle>
          </template>
        </g>
        <text
          v-for="label in geometry.pointLabels"
          :key="`point-${label.key}`"
          :x="label.x"
          :y="label.y"
          text-anchor="middle"
          class="font-semibold"
          :fill="label.color"
          data-point-label
        >
          {{ label.text }}
        </text>
        <text
          v-for="label in geometry.labels"
          :key="`end-${label.key}`"
          :x="label.end.x + 10"
          :y="label.labelY + 4"
          class="font-semibold"
          :fill="label.color"
        >
          {{ label.end.value }}
        </text>
      </svg>
    </div>
  </div>
</template>
