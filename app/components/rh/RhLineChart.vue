<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import type { NoteMark } from "~/utils/overview-notes";
import {
  formatAxisDay,
  axisTicks,
  lineBridges,
  lineSegments,
  listDays,
  markIndex,
  nudgeLabels,
  RH_SERIES_COLOR,
  scaleY,
  tickIndexes,
  xTickCount,
  type RhAxisKind,
  type RhSeriesColor,
} from "~/utils/rh-chart";
import { localeTag } from "~~/shared/utils/locale-tag";
import type { SerpGapDay } from "~~/shared/types/serp-rankings";

const props = withDefaults(
  defineProps<{
    startDate: string;
    endDate: string;
    series: Array<{
      key: string;
      name: string;
      color: RhSeriesColor;
      points: Array<{ date: string; value: number | null }>;
      /** The own domain, whose reasons a gap names first. */
      own?: boolean;
      /** Why a point is null; read with `bridgeGaps` only. */
      gaps?: SerpGapDay[];
    }>;
    /** Average position: 1 belongs on top. */
    inverted?: boolean;
    marks?: NoteMark[];
    /** What the chart shows, read out in place of the drawing. */
    summary: string;
    height?: number;
    /**
     * What the y axis measures. A position axis never goes below 1, count and
     * ratio axes start at 0, a percent axis spans the data within 0 to 100.
     */
    axis?: RhAxisKind;
    /** The number without its unit. */
    format?: (value: number) => string;
    /** Appended to the y labels, end labels and hover texts, e.g. " %". */
    unit?: string;
    /** The language of the dates and of the default number format. */
    locale?: string;
    /** Names and last values at the right end of the lines. */
    endLabel?: boolean;
    /**
     * Links two measured points across the days between them with a thin
     * dashed line, and says on each null day why it has no value (RANKH-160).
     */
    bridgeGaps?: boolean;
  }>(),
  {
    inverted: false,
    marks: () => [],
    height: 236,
    axis: "position",
    format: undefined,
    unit: "",
    locale: "de",
    endLabel: true,
    bridgeGaps: false,
  },
);

/** A value as the chart prints it. */
const number = (value: number) =>
  props.format?.(value) ??
  value.toLocaleString(localeTag(props.locale), { maximumFractionDigits: 1 });
const withUnit = (value: number) => `${number(value)}${props.unit}`;

const frame = ref<HTMLElement | null>(null);
/* The initial width is what the server renders with. */
const { width } = useElementSize(frame, { width: 520, height: 0 });

const bottom = 28;
const LABEL_GAP = 18;

/* On a phone the names would take half the card, so they go under the plot.
   The limit stays below the overview's half-width card on a desktop (~420px). */
const legendBelow = computed(
  () => props.series.length > 1 && width.value < 400,
);
/* A single line needs no name where the names would squeeze the plot. */
const endLabels = computed(
  () =>
    props.endLabel &&
    !legendBelow.value &&
    (props.series.length > 1 || width.value >= 440),
);
/* Lines are named at their right end; this is the room for the names. */
const right = computed(() => {
  if (!endLabels.value) return 8;
  return (width.value < 440 ? 120 : 160) + props.unit.length * 7;
});
const nameLength = computed(() => (width.value < 440 ? 11 : 17));

const shorten = (name: string) =>
  name.length > nameLength.value
    ? `${name.slice(0, nameLength.value - 1)}…`
    : name;

const chart = computed(() => {
  const top = props.marks.length > 0 ? 22 : 8;
  const plot = { top, height: props.height - top - bottom };
  const days = listDays(props.startDate, props.endDate);
  const ticks = axisTicks(
    props.series.flatMap((line) =>
      line.points.flatMap((point) =>
        point.value === null ? [] : [point.value],
      ),
    ),
    props.axis,
  );
  /* Positions are short; counts and percentages get the room their longest
     label needs, such as "10.000" or "100 %". */
  const left =
    props.axis === "position"
      ? 34
      : Math.max(
          34,
          14 + 7 * Math.max(...ticks.map((tick) => withUnit(tick).length)),
        );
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
        text: `${line.name}, ${formatAxisDay(point.date, props.locale)}: ${withUnit(point.value)}`,
      })),
    );
    const last = lineSegments(placed).at(-1)?.at(-1);
    /* Only across days without figures for a reason, see lineBridges. */
    const gapDays = new Set(line.gaps?.map((day) => day.date));
    const bridges = props.bridgeGaps
      ? lineBridges(placed, (point) => gapDays.has(point.date)).map(
          ({ from, to }) => ({
            x1: from.x,
            y1: y(from.value),
            x2: to.x,
            y2: y(to.value),
          }),
        )
      : [];

    return {
      key: line.key,
      name: line.name,
      own: line.own,
      gaps: line.gaps,
      points: placed,
      color: RH_SERIES_COLOR[line.color],
      segments,
      bridges,
      end: last
        ? { x: last.x, y: y(last.value), value: withUnit(last.value) }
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
    labels: endLabels.value
      ? ended.map((line, index) => ({ ...line, labelY: labelY[index]! }))
      : [],
    legend: legendBelow.value ? ended : [],
    grid: ticks.map((tick) => ({ tick, y: y(tick) })),
    xTicks: tickIndexes(days.length, xTickCount(plotWidth)).map((index) => ({
      x: x(index),
      label: formatAxisDay(days[index]!, props.locale),
    })),
    marks: props.marks.flatMap((mark) => {
      const index = markIndex(mark.date, days);
      return index === null ? [] : [{ ...mark, x: x(index) }];
    }),
  };
});
</script>

<template>
  <div ref="frame" class="w-full min-w-0" :class="{ relative: bridgeGaps }">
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
          {{ withUnit(line.tick) }}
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
        <!-- Across a gap: thinner and dashed, a dot at each measured end. -->
        <g
          v-for="(bridge, index) in line.bridges"
          :key="`bridge-${index}`"
          data-bridge
        >
          <line
            :x1="bridge.x1"
            :y1="bridge.y1"
            :x2="bridge.x2"
            :y2="bridge.y2"
            :stroke="line.color"
            stroke-width="1"
            stroke-dasharray="2 3"
          />
          <circle :cx="bridge.x1" :cy="bridge.y1" r="2.5" :fill="line.color" />
          <circle :cx="bridge.x2" :cy="bridge.y2" r="2.5" :fill="line.color" />
        </g>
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
    <RhGapStrips
      v-if="bridgeGaps"
      :lines="chart.lines"
      :start="chart.left"
      :end="chart.left + chart.plotWidth"
      :top="chart.plot.top"
      :height="chart.plot.height"
      :width="width"
      :locale="locale"
    />
    <ul
      v-if="chart.legend.length > 0"
      class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]"
    >
      <li
        v-for="line in chart.legend"
        :key="line.key"
        class="flex max-w-full min-w-0 items-center gap-1.5"
      >
        <span
          class="size-2 shrink-0 rounded-full"
          :style="{ backgroundColor: line.color }"
          aria-hidden="true"
        />
        <span class="min-w-0 truncate font-medium text-fg" :title="line.name">
          {{ line.name }}
        </span>
        <span class="shrink-0 text-fg-2">{{ line.end.value }}</span>
      </li>
    </ul>
  </div>
</template>
