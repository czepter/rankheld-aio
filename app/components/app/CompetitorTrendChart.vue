<script setup lang="ts">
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

const { locale } = useI18n();

const VIEWBOX = {
  width: 720,
  height: 224,
  left: 44,
  right: 700,
  top: 12,
  bottom: 190,
};

/** Gridline count, and with it the number of value labels on the axis. */
const AXIS_STEPS = 4;

/** Beyond this many days the axis prints a subset, evenly spaced. */
const MAX_DATE_TICKS = 7;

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

/** Rounds an axis maximum up to 1, 2, or 5 × a power of ten, so tick labels
 * land on numbers a reader can divide in their head. */
function niceCeiling(value: number) {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step =
    normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

const axisMax = computed(() => {
  const values: number[] = [];
  for (const entry of props.series)
    for (const point of entry.points) {
      const value = valueOf(point);
      if (value !== null) values.push(value);
    }
  return niceCeiling(values.length === 0 ? 1 : Math.max(...values));
});

const xFor = (date: string) => {
  const index = dates.value.indexOf(date);
  if (dates.value.length <= 1) return VIEWBOX.left;
  const span = VIEWBOX.right - VIEWBOX.left;
  return VIEWBOX.left + (index / (dates.value.length - 1)) * span;
};

const yFor = (value: number) => {
  const span = VIEWBOX.bottom - VIEWBOX.top;
  const ratio = value / (axisMax.value || 1);
  // Average position reads better small, so the axis flips: 0 sits at the top.
  return inverted.value
    ? VIEWBOX.top + ratio * span
    : VIEWBOX.bottom - ratio * span;
};

const formatValue = (value: number | null) => {
  if (value === null) return "—";
  return props.metric === "avgPosition"
    ? value.toFixed(1)
    : `${value.toFixed(1)} %`;
};

const formatDate = (date: string) =>
  new Date(`${date}T00:00:00.000Z`).toLocaleDateString(locale.value, {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });

/**
 * Value gridlines. Without them the old chart had no readable scale at all:
 * a line's height carried no number, so two domains three points apart and
 * two domains thirty points apart looked the same.
 */
const gridLines = computed(() =>
  Array.from({ length: AXIS_STEPS + 1 }, (_, step) => {
    const value = (axisMax.value / AXIS_STEPS) * step;
    return { value, label: formatValue(value), y: yFor(value) };
  }),
);

const dateTicks = computed(() => {
  const all = dates.value;
  if (all.length === 0) return [];
  if (all.length <= MAX_DATE_TICKS)
    return all.map((date) => ({
      date,
      label: formatDate(date),
      x: xFor(date),
    }));

  const step = (all.length - 1) / (MAX_DATE_TICKS - 1);
  return Array.from({ length: MAX_DATE_TICKS }, (_, index) => {
    const date = all[Math.round(index * step)] as string;
    return { date, label: formatDate(date), x: xFor(date) };
  });
});

/**
 * Competitors are greys stepped by rank, not a palette: one coloured line
 * means the eye finds the project instantly. The ramp is deliberately bright
 * — the previous #8a8a8a…#414141 steps were indistinguishable from each other
 * on the dark surface — and each rank also carries its own dash pattern, so
 * the lines stay separable where they cross or where a reader cannot rely on
 * fine luminance differences at all.
 */
const COMPETITOR_STROKES = [
  "#e8e8e3",
  "#b9b9b2",
  "#8f8f88",
  "#6d6d67",
  "#52524d",
] as const;

const COMPETITOR_DASHES = ["", "", "5 3", "1 3", "6 3 1 3"] as const;

const lines = computed(() => {
  let competitorIndex = -1;

  return props.series.map((entry) => {
    if (!entry.own) competitorIndex += 1;
    const rank = Math.min(competitorIndex, COMPETITOR_STROKES.length - 1);
    const drawable = entry.points.filter((point) => valueOf(point) !== null);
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
      stroke: entry.own
        ? "var(--primary)"
        : (COMPETITOR_STROKES[rank] as string),
      dash: entry.own ? "" : (COMPETITOR_DASHES[rank] as string),
      points: drawable
        .map((point) => `${xFor(point.date)},${yFor(valueOf(point) as number)}`)
        .join(" "),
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

const hasData = computed(() => lines.value.some((line) => line.hasPoints));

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

const formatDelta = (value: number | null) => {
  if (value === null) return "—";
  if (value === 0) return "±0";
  return `${value > 0 ? "+" : "−"}${Math.abs(value).toFixed(1)}`;
};
</script>

<template>
  <div class="prototype-card p-4">
    <p v-if="!hasData" class="py-10 text-center text-xs text-muted-foreground">
      {{ $t("serp.competitors.chart.noMeasurements") }}
    </p>
    <div v-else class="flex flex-col gap-4 lg:flex-row lg:gap-5">
      <svg
        :viewBox="`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`"
        class="w-full min-w-0 flex-1"
        role="img"
        :aria-label="$t('serp.competitors.chart.ariaLabel')"
      >
        <g>
          <line
            v-for="grid in gridLines"
            :key="`grid-${grid.value}`"
            :x1="VIEWBOX.left"
            :x2="VIEWBOX.right"
            :y1="grid.y"
            :y2="grid.y"
            stroke="var(--border)"
            stroke-width="1"
          />
          <text
            v-for="grid in gridLines"
            :key="`grid-label-${grid.value}`"
            :x="VIEWBOX.left - 8"
            :y="grid.y + 3.5"
            text-anchor="end"
            class="text-[10.5px]"
            fill="var(--muted-foreground)"
          >
            {{ grid.label }}
          </text>
        </g>

        <text
          v-for="tick in dateTicks"
          :key="`tick-${tick.date}`"
          :x="tick.x"
          :y="VIEWBOX.bottom + 20"
          text-anchor="middle"
          class="text-[10.5px]"
          fill="var(--muted-foreground)"
        >
          {{ tick.label }}
        </text>

        <polyline
          v-for="line in lines"
          :key="line.domain"
          :points="line.points"
          fill="none"
          :stroke="line.stroke"
          :stroke-width="line.own ? 3 : 1.6"
          :stroke-dasharray="line.dash || undefined"
          stroke-linejoin="round"
          stroke-linecap="round"
          :data-own="line.own ? 'true' : 'false'"
        />
        <circle
          v-for="point in endpoints"
          :key="`${point.domain}-dot`"
          :cx="point.x"
          :cy="point.y"
          :r="point.own ? 4 : 3"
          :fill="point.stroke"
        />
      </svg>

      <ul
        class="flex w-full shrink-0 flex-col lg:w-72"
        :aria-label="$t('serp.competitors.chart.legendLabel')"
      >
        <li
          class="flex items-center justify-between border-b border-border pb-1.5 text-[10.5px] uppercase tracking-wider text-muted-foreground"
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
            class="font-mono text-xs font-semibold tabular-nums"
            :class="line.own ? 'text-primary' : ''"
          >
            {{ line.latestLabel }}
          </span>
          <span
            class="w-11 text-right font-mono text-[11px] tabular-nums"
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
