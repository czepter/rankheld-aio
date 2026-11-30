<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import type { NoteMark } from "~/utils/overview-notes";
import {
  countTicks,
  formatAxisDay,
  lineSegments,
  listDays,
  markIndex,
  nudgeLabels,
  percentTicks,
  positionTicks,
  RH_SERIES_COLOR,
  scaleY,
  tickIndexes,
  type RhSeriesColor,
} from "~/utils/rh-chart";

const props = withDefaults(
  defineProps<{
    startDate: string;
    endDate: string;
    series: Array<{
      key: string;
      name: string;
      color: RhSeriesColor;
      points: Array<{ date: string; value: number | null }>;
    }>;
    /** Average position: 1 belongs on top. */
    inverted?: boolean;
    /**
     * What the y axis counts. A position axis never goes below 1, a count
     * axis starts at 0, a percent axis spans the data within 0 to 100.
     */
    scale?: "position" | "count" | "percent";
    /** Appended to the y labels, end labels and hover texts, e.g. " %". */
    unit?: string;
    marks?: NoteMark[];
    /** What the chart shows, read out in place of the drawing. */
    summary: string;
    height?: number;
  }>(),
  {
    inverted: false,
    scale: "position",
    unit: "",
    marks: () => [],
    height: 236,
  },
);

const frame = ref<HTMLElement | null>(null);
/* The initial width is what the server renders with. */
const { width } = useElementSize(frame, { width: 520, height: 0 });

const format = (value: number) =>
  `${value.toLocaleString("de-DE", { maximumFractionDigits: 1 })}${props.unit}`;

const TICKS = {
  position: positionTicks,
  count: (values: number[]) => countTicks(Math.max(0, ...values)),
  percent: percentTicks,
};

const bottom = 28;
const LABEL_GAP = 18;

/* Lines are named at their right end; this is the room for the names. */
const right = computed(
  () => (width.value < 440 ? 120 : 160) + props.unit.length * 7,
);
const nameLength = computed(() => (width.value < 440 ? 11 : 17));

const shorten = (name: string) =>
  name.length > nameLength.value
    ? `${name.slice(0, nameLength.value - 1)}…`
    : name;

const chart = computed(() => {
  const top = props.marks.length > 0 ? 22 : 8;
  const plot = { top, height: props.height - top - bottom };
  const days = listDays(props.startDate, props.endDate);
  const ticks = TICKS[props.scale](
    props.series.flatMap((line) =>
      line.points.flatMap((point) =>
        point.value === null ? [] : [point.value],
      ),
    ),
  );
  /* Positions are short; counts and percentages get the room their longest
     label needs, such as "10.000" or "100 %". */
  const left =
    props.scale === "position"
      ? 34
      : Math.max(34, Math.max(...ticks.map((t) => format(t).length)) * 7 + 14);
  const plotWidth = Math.max(width.value - left - right.value, 1);
  const domain = { min: ticks[0]!, max: ticks.at(-1)! };
  const y = (value: number) => scaleY(value, domain, plot, props.inverted);
  const x = (index: number) =>
    left + (index * plotWidth) / Math.max(days.length - 1, 1);

  const lines = props.series.map((line) => {
    /* Placed by date: a day that was never measured leaves no point and does
       not break the line, a measured day with an unknown position does. */
    const placed = line.points.flatMap((point) => {
      const index = markIndex(point.date, days);
      return index === null ? [] : [{ ...point, x: x(index) }];
    });
    const segments = lineSegments(placed).map((run) =>
      run.map((point) => ({
        x: point.x,
        y: y(point.value),
        text: `${line.name}, ${formatAxisDay(point.date)}: ${format(point.value)}`,
      })),
    );
    const last = lineSegments(placed).at(-1)?.at(-1);

    return {
      key: line.key,
      name: line.name,
      color: RH_SERIES_COLOR[line.color],
      segments,
      end: last
        ? { x: last.x, y: y(last.value), value: format(last.value) }
        : null,
    };
  });

  const ended = lines.flatMap((line) =>
    line.end ? [{ ...line, end: line.end }] : [],
  );
  const labelY = nudgeLabels(
    ended.map((line) => line.end.y),
    LABEL_GAP,
    { min: plot.top, max: plot.top + plot.height },
  );

  return {
    plot,
    left,
    plotWidth,
    lines,
    labels: ended.map((line, index) => ({ ...line, labelY: labelY[index]! })),
    grid: ticks.map((tick) => ({ tick, y: y(tick) })),
    /* A narrow count or percent chart shows fewer days, so that the dates do
       not run into each other. */
    xTicks: tickIndexes(
      days.length,
      props.scale === "position"
        ? undefined
        : Math.max(2, Math.min(5, Math.floor(plotWidth / 60))),
    ).map((index) => ({
      x: x(index),
      label: formatAxisDay(days[index]!),
    })),
    marks: props.marks.flatMap((mark) => {
      const index = markIndex(mark.date, days);
      return index === null ? [] : [{ ...mark, x: x(index) }];
    }),
  };
});
</script>

<template>
  <div ref="frame" class="w-full min-w-0">
    <svg
      width="100%"
      :height="height"
      :viewBox="`0 0 ${width} ${height}`"
      class="block overflow-visible text-[12px]"
      role="img"
      :aria-label="summary"
    >
      <g v-for="line in chart.grid" :key="line.tick">
        <line
          :x1="chart.left"
          :x2="chart.left + chart.plotWidth"
          :y1="line.y"
          :y2="line.y"
          stroke="var(--grid)"
        />
        <text
          :x="chart.left - 10"
          :y="line.y + 4"
          text-anchor="end"
          fill="var(--rh-muted)"
        >
          {{ format(line.tick) }}
        </text>
      </g>
      <text
        v-for="tick in chart.xTicks"
        :key="tick.x"
        :x="tick.x"
        :y="height - 6"
        text-anchor="middle"
        fill="var(--rh-muted)"
      >
        {{ tick.label }}
      </text>

      <RhNoteMarks
        :marks="chart.marks"
        :top="chart.plot.top"
        :bottom="chart.plot.top + chart.plot.height"
      />

      <g v-for="line in chart.lines" :key="line.key">
        <template v-for="(run, index) in line.segments" :key="index">
          <polyline
            v-if="run.length > 1"
            :points="run.map((point) => `${point.x},${point.y}`).join(' ')"
            fill="none"
            :stroke="line.color"
            stroke-width="1.8"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
          <!-- A lone measurement has no line, so it gets a dot. -->
          <circle
            v-else
            :cx="run[0]!.x"
            :cy="run[0]!.y"
            r="2.5"
            :fill="line.color"
          />
          <!-- Hover targets only. Sixty tab stops with nothing to activate
               would bury the page; by keyboard the table view has the same
               values. -->
          <circle
            v-for="point in run"
            :key="point.x"
            :cx="point.x"
            :cy="point.y"
            r="5"
            class="fill-transparent"
          >
            <title>{{ point.text }}</title>
          </circle>
        </template>
      </g>

      <g v-for="label in chart.labels" :key="`label-${label.key}`">
        <title>{{ label.name }} {{ label.end.value }}</title>
        <circle :cx="label.end.x" :cy="label.end.y" r="4" :fill="label.color" />
        <path
          :d="`M${label.end.x + 6} ${label.end.y}L${chart.left + chart.plotWidth + 14} ${label.labelY}H${chart.left + chart.plotWidth + 20}`"
          stroke="var(--chart-guide)"
          fill="none"
        />
        <text
          :x="chart.left + chart.plotWidth + 24"
          :y="label.labelY + 4"
          class="font-medium"
          fill="var(--fg)"
        >
          {{ shorten(label.name) }}
          <tspan class="font-normal" fill="var(--fg-2)">
            {{ label.end.value }}
          </tspan>
        </text>
      </g>
    </svg>
  </div>
</template>
