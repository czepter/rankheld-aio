<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import {
  COMPETITOR_BRIDGE,
  competitorSeriesStyle,
  markerCrossPath,
  markerPolygon,
  OWN_SERIES_STYLE,
  sampleMarkerPoints,
} from "~/utils/competitor-series";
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

const BRIDGE = COMPETITOR_BRIDGE;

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

const lines = computed(() => {
  let competitorIndex = -1;

  return props.series.map((entry) => {
    if (!entry.own) competitorIndex += 1;
    const style = entry.own
      ? OWN_SERIES_STYLE
      : competitorSeriesStyle(competitorIndex);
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
    // A day without a known position ends the run; the bridge below links
    // the runs, it draws no value for the days between them.
    const runs = lineSegments(placed).map((run) =>
      run.map((point) => ({ x: point.x, y: yFor(point.value) })),
    );

    return {
      domain: entry.domain,
      own: entry.own,
      stroke: style.stroke,
      dash: style.dash,
      linecap: style.linecap,
      strokeWidth: style.width,
      marker: style.marker,
      runs,
      markers: sampleMarkerPoints(runs),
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
                :stroke-width="line.strokeWidth"
                :stroke-dasharray="line.dash || undefined"
                stroke-linejoin="round"
                :stroke-linecap="line.linecap"
              />
            </template>
            <!-- Distinct geometric markers along each measured run and at the
                 latest point (including lone measurements), mirrored in the
                 legend so every series stays distinct in greyscale (RANKH-167). -->
            <g
              v-for="(point, index) in line.markers"
              :key="`marker-${index}`"
              :data-marker-shape="line.marker"
            >
              <circle
                v-if="line.marker === 'circle'"
                :cx="point.x"
                :cy="point.y"
                :r="line.own ? 3.8 : 3.4"
                :fill="line.stroke"
              />
              <rect
                v-else-if="line.marker === 'square'"
                :x="point.x - 3.2"
                :y="point.y - 3.2"
                width="6.4"
                height="6.4"
                :fill="line.stroke"
              />
              <polygon
                v-else-if="
                  line.marker === 'diamond' || line.marker === 'triangle'
                "
                :points="markerPolygon(line.marker, point.x, point.y, 4.2)"
                :fill="line.stroke"
              />
              <circle
                v-else-if="line.marker === 'ring'"
                :cx="point.x"
                :cy="point.y"
                r="3.4"
                fill="var(--card)"
                :stroke="line.stroke"
                stroke-width="1.8"
              />
              <template v-else-if="line.marker === 'cross'">
                <circle :cx="point.x" :cy="point.y" r="4" fill="var(--card)" />
                <path
                  :d="markerCrossPath(point.x, point.y, 3.2)"
                  :stroke="line.stroke"
                  stroke-width="1.8"
                  stroke-linecap="round"
                />
              </template>
            </g>
          </g>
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
            width="36"
            height="12"
            viewBox="0 0 36 12"
            aria-hidden="true"
            class="shrink-0 overflow-visible"
            :data-legend-marker="line.marker"
          >
            <line
              x1="0"
              y1="6"
              x2="36"
              y2="6"
              :stroke="line.stroke"
              :stroke-width="line.strokeWidth"
              :stroke-dasharray="line.dash || undefined"
              :stroke-linecap="line.linecap"
            />
            <circle
              v-if="line.marker === 'circle'"
              cx="18"
              cy="6"
              r="3.5"
              :fill="line.stroke"
            />
            <rect
              v-else-if="line.marker === 'square'"
              x="14.8"
              y="2.8"
              width="6.4"
              height="6.4"
              :fill="line.stroke"
            />
            <polygon
              v-else-if="
                line.marker === 'diamond' || line.marker === 'triangle'
              "
              :points="markerPolygon(line.marker, 18, 6, 4)"
              :fill="line.stroke"
            />
            <circle
              v-else-if="line.marker === 'ring'"
              cx="18"
              cy="6"
              r="3.4"
              fill="var(--card)"
              :stroke="line.stroke"
              stroke-width="1.8"
            />
            <template v-else-if="line.marker === 'cross'">
              <circle cx="18" cy="6" r="4" fill="var(--card)" />
              <path
                :d="markerCrossPath(18, 6, 3.2)"
                :stroke="line.stroke"
                stroke-width="1.8"
                stroke-linecap="round"
              />
            </template>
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
