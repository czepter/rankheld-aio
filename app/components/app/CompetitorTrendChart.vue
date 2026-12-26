<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import { formatTrendChange } from "~/utils/prototype-format";
import {
  axisTicks,
  formatAxisDay,
  lineBridges,
  lineSegments,
  listDays,
  markIndex,
  scaleY,
  tickIndexes,
  xTickCount,
} from "~/utils/rh-chart";
import type { SerpGapDay } from "~~/shared/types/serp-rankings";

type SeriesPoint = {
  date: string;
  visibility: number | null;
  avgPosition: number | null;
  coverage: number | null;
};

type Series = {
  domain: string;
  own: boolean;
  points: SeriesPoint[];
  /** Why a point has no figures (RANKH-160). */
  gaps?: SerpGapDay[];
};

/* The link across a gap: thinner than every line and in a pattern none of
   them has (see COMPETITOR_DASHES), with a dot at each measured end. */
const BRIDGE = { width: 1, dash: "2 3", dot: 2 } as const;

const props = defineProps<{
  series: Series[];
  metric: "visibility" | "avgPosition" | "coverage";
}>();

/*
 * Drawn like RhLineChart: the SVG is measured in pixels instead of scaling a
 * fixed viewBox to the card, so the type stays at 12px and the strokes keep
 * their width however wide the card is.
 */
const frame = ref<HTMLElement | null>(null);
/* The initial width is what the server renders with. */
const { width } = useElementSize(frame, { width: 720, height: 0 });

/* Taller than the overview charts: the legend beside it lists every domain. */
const HEIGHT = 320;
const PLOT = { top: 8, bottom: 28, right: 8 };

const inverted = computed(() => props.metric === "avgPosition");

const valueOf = (point: SeriesPoint) =>
  props.metric === "visibility"
    ? point.visibility
    : props.metric === "coverage"
      ? point.coverage
      : point.avgPosition;

const formatNumber = (value: number) =>
  value.toLocaleString("de-DE", { maximumFractionDigits: 1 });

const formatValue = (value: number | null) => {
  if (value === null) return "—";
  return props.metric === "avgPosition"
    ? formatNumber(value)
    : `${formatNumber(value)} %`;
};

/** Every calendar day the series cover, so a missed day keeps its width. */
const days = computed(() => {
  const measured = props.series.flatMap((entry) =>
    entry.points.map((point) => point.date),
  );
  if (measured.length === 0) return [];
  const sorted = [...measured].sort();
  return listDays(sorted[0]!, sorted.at(-1)!);
});

const ticks = computed(() =>
  axisTicks(
    props.series.flatMap((entry) =>
      entry.points.flatMap((point) => {
        const value = valueOf(point);
        return value === null ? [] : [value];
      }),
    ),
    inverted.value ? "position" : "ratio",
  ),
);

const plotLeft = computed(() =>
  Math.max(
    34,
    14 + 7 * Math.max(...ticks.value.map((tick) => formatValue(tick).length)),
  ),
);
const plotWidth = computed(() =>
  Math.max(width.value - plotLeft.value - PLOT.right, 1),
);
const plotBox = { top: PLOT.top, height: HEIGHT - PLOT.top - PLOT.bottom };

const xFor = (date: string) => {
  const index = markIndex(date, days.value) ?? 0;
  return (
    plotLeft.value +
    (index * plotWidth.value) / Math.max(days.value.length - 1, 1)
  );
};

const yFor = (value: number) =>
  scaleY(
    value,
    { min: ticks.value[0]!, max: ticks.value.at(-1)! },
    plotBox,
    inverted.value,
  );

/** Value gridlines, so a line's height carries a number. */
const gridLines = computed(() =>
  ticks.value.map((value) => ({
    value,
    label: formatValue(value),
    y: yFor(value),
  })),
);

/** Date axis, as many labels as fit at about 60px each. */
const dateTicks = computed(() =>
  tickIndexes(days.value.length, xTickCount(plotWidth.value)).map((index) => {
    const date = days.value[index]!;
    return { date, label: formatAxisDay(date), x: xFor(date) };
  }),
);

/**
 * The project is blue (own data), the strongest competitor orange, the rest
 * greys stepped by rank. All are tokens, so they hold contrast in both themes.
 * Each rank also carries its own dash pattern, so the lines stay separable
 * where they cross or where a reader cannot rely on fine luminance differences
 * at all.
 */
const COMPETITOR_STROKES = [
  "var(--orange)",
  "var(--fg-2)",
  "var(--rh-muted)",
  "var(--grey-series)",
  "var(--chart-guide)",
] as const;

const COMPETITOR_DASHES = ["", "", "5 3", "1 3", "6 3 1 3"] as const;

const lines = computed(() => {
  let competitorIndex = -1;

  return props.series.map((entry) => {
    if (!entry.own) competitorIndex += 1;
    const rank = Math.min(competitorIndex, COMPETITOR_STROKES.length - 1);
    const drawable = entry.points.filter((point) => valueOf(point) !== null);
    const placed = entry.points.map((point) => ({
      date: point.date,
      value: valueOf(point),
      x: xFor(point.date),
    }));
    const first = drawable[0];
    const last = drawable.at(-1);
    const latest = last ? valueOf(last) : null;
    const earliest = first ? valueOf(first) : null;
    const delta =
      latest !== null && earliest !== null
        ? Math.round((latest - earliest) * 10) / 10
        : null;

    return {
      domain: entry.domain,
      own: entry.own,
      stroke: entry.own ? "var(--blue)" : (COMPETITOR_STROKES[rank] as string),
      dash: entry.own ? "" : (COMPETITOR_DASHES[rank] as string),
      // A day without a known position ends the run; the bridge below links
      // the runs, it draws no value for the days between them.
      runs: lineSegments(placed).map((run) =>
        run.map((point) => ({ x: point.x, y: yFor(point.value) })),
      ),
      bridges: lineBridges(placed, (point) =>
        Boolean(entry.gaps?.some((day) => day.date === point.date)),
      ).map(({ from, to }) => ({
        x1: from.x,
        y1: yFor(from.value),
        x2: to.x,
        y2: yFor(to.value),
      })),
      placed,
      gaps: entry.gaps,
      lastX: last ? xFor(last.date) : null,
      lastY: last ? yFor(valueOf(last) as number) : null,
      latest,
      latestLabel: formatValue(latest),
      delta,
      // For average position a smaller number is the better one, so the sign
      // that reads as progress flips with the metric.
      deltaIsGood:
        delta === null || delta === 0
          ? null
          : inverted.value
            ? delta < 0
            : delta > 0,
      hasPoints: drawable.length > 0,
    };
  });
});

/* The project's own line is drawn last, so no competitor covers it. */
const drawOrder = computed(() =>
  [...lines.value].sort((a, b) => Number(a.own) - Number(b.own)),
);

const hasData = computed(() => lines.value.some((line) => line.hasPoints));
/* Measured days that are all gaps: the own position was unknown on each of
   them, which is "unknown", not "no measurement" (RANKH-138, RANKH-144). */
const onlyGaps = computed(() =>
  props.series.some((series) => series.points.length > 0),
);

// A single-point series draws no polyline at all (a line needs two points),
// so without an explicit marker a domain with exactly one measurement is
// invisible on the chart. Marking every line's latest point makes it visible
// regardless of history length.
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

/**
 * The legend replaces the endpoint labels the chart used to float in the
 * plotting area. Those could only carry a domain name; a list carries the
 * current value and the change over the window as well, and it never has to
 * be nudged out of the way of another label.
 */
const legend = computed(() =>
  [...lines.value]
    .filter((line) => line.hasPoints)
    .sort((left, right) => {
      if (left.own !== right.own) return left.own ? 1 : -1;
      const leftValue = left.latest ?? 0;
      const rightValue = right.latest ?? 0;
      return inverted.value ? leftValue - rightValue : rightValue - leftValue;
    }),
);

const formatDelta = formatTrendChange;
</script>

<template>
  <div class="min-w-0">
    <p v-if="!hasData" class="text-sm text-fg-2">
      {{
        onlyGaps
          ? $t("serp.keywordsPage.rank.unknown")
          : $t("serp.competitors.chart.noMeasurements")
      }}
    </p>
    <div v-else class="flex flex-col gap-4 lg:flex-row lg:gap-5">
      <div ref="frame" class="relative w-full min-w-0 flex-1">
        <svg
          width="100%"
          :height="HEIGHT"
          :viewBox="`0 0 ${width} ${HEIGHT}`"
          class="block overflow-visible text-[12px]"
          role="img"
          :aria-label="$t('serp.competitors.chart.ariaLabel')"
        >
          <g v-for="grid in gridLines" :key="`grid-${grid.value}`">
            <line
              :x1="plotLeft"
              :x2="plotLeft + plotWidth"
              :y1="grid.y"
              :y2="grid.y"
              stroke="var(--grid)"
            />
            <text
              :x="plotLeft - 10"
              :y="grid.y + 4"
              text-anchor="end"
              fill="var(--rh-muted)"
            >
              {{ grid.label }}
            </text>
          </g>

          <text
            v-for="tick in dateTicks"
            :key="`tick-${tick.date}`"
            :x="tick.x"
            :y="HEIGHT - 6"
            text-anchor="middle"
            fill="var(--rh-muted)"
          >
            {{ tick.label }}
          </text>

          <g
            v-for="line in drawOrder"
            :key="line.domain"
            :data-own="line.own ? 'true' : 'false'"
          >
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
                :stroke="line.stroke"
                :stroke-width="BRIDGE.width"
                :stroke-dasharray="BRIDGE.dash"
              />
              <circle
                :cx="bridge.x1"
                :cy="bridge.y1"
                :r="BRIDGE.dot"
                :fill="line.stroke"
              />
              <circle
                :cx="bridge.x2"
                :cy="bridge.y2"
                :r="BRIDGE.dot"
                :fill="line.stroke"
              />
            </g>
            <template v-for="(run, index) in line.runs" :key="index">
              <polyline
                v-if="run.length > 1"
                :points="run.map((point) => `${point.x},${point.y}`).join(' ')"
                fill="none"
                :stroke="line.stroke"
                :stroke-width="line.own ? 2.4 : 1.5"
                :stroke-dasharray="line.dash || undefined"
                stroke-linejoin="round"
                stroke-linecap="round"
              />
              <!-- A lone measurement has no line, so it gets a dot. -->
              <circle
                v-else
                :cx="run[0]!.x"
                :cy="run[0]!.y"
                r="2.5"
                :fill="line.stroke"
              />
            </template>
          </g>
          <circle
            v-for="point in endpoints"
            :key="`${point.domain}-dot`"
            :cx="point.x"
            :cy="point.y"
            :r="point.own ? 4 : 3"
            :fill="point.stroke"
          />
        </svg>
        <RhGapStrips
          :lines="
            lines.map((line) => ({
              name: line.domain,
              own: line.own,
              points: line.placed,
              gaps: line.gaps,
            }))
          "
          :start="plotLeft"
          :end="plotLeft + plotWidth"
          :top="plotBox.top"
          :height="plotBox.height"
          :width="width"
        />
      </div>

      <ul
        class="flex w-full shrink-0 flex-col lg:w-72"
        :aria-label="$t('serp.competitors.chart.legendLabel')"
      >
        <li
          class="flex items-center justify-between border-b border-border pb-1.5 text-[10.5px] text-muted-foreground"
        >
          <span>{{ $t("serp.competitors.ranking.domain") }}</span>
          <span>{{ $t("serp.competitors.chart.legendChange") }}</span>
        </li>
        <li
          v-for="line in legend"
          :key="`legend-${line.domain}`"
          class="flex items-center gap-2 border-b border-border/50 py-1.5 last:border-0"
          :class="line.own ? 'rounded-sm bg-primary/[0.07] px-1.5' : ''"
        >
          <svg
            width="16"
            height="4"
            aria-hidden="true"
            class="shrink-0 overflow-visible"
          >
            <line
              x1="0"
              y1="2"
              x2="16"
              y2="2"
              :stroke="line.stroke"
              :stroke-width="line.own ? 4 : 2.5"
              :stroke-dasharray="line.dash || undefined"
            />
          </svg>
          <span
            class="min-w-0 flex-1 truncate text-xs"
            :class="line.own ? 'font-semibold text-primary' : ''"
          >
            {{ line.domain }}
          </span>
          <span
            class="tabular-nums text-xs font-semibold"
            :class="line.own ? 'text-primary' : ''"
          >
            {{ line.latestLabel }}
          </span>
          <span
            class="w-11 text-right tabular-nums text-[11px]"
            :class="
              line.deltaIsGood === null
                ? 'text-muted-foreground'
                : line.deltaIsGood
                  ? 'text-success'
                  : 'text-destructive'
            "
          >
            {{ formatDelta(line.delta) }}
          </span>
        </li>
      </ul>
    </div>
  </div>
</template>
