<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import { formatIsoDay } from "~~/shared/utils/detail-format";
import { shortLevel } from "~/utils/milestones";
import { formatAxisDay, tickIndexes, xTickCount } from "~/utils/rh-chart";
import type {
  MilestoneLevel,
  MilestonePoint,
} from "~~/shared/types/milestones";
import { nextLevel } from "~~/shared/utils/milestones";

/* The daily value of a track with a line for every level: reached levels solid
   in amber with their day at the right end and a dot where the value first
   crossed them, the next level dashed. A count draws as a step line. */
const props = defineProps<{
  series: MilestonePoint[];
  levels: MilestoneLevel[];
  step: boolean;
  /** What the chart shows, read out in place of the drawing. */
  summary: string;
}>();

const { locale } = useI18n();

const frame = ref<HTMLElement | null>(null);
/* The initial width is what the server renders with. */
const { width } = useElementSize(frame, { width: 720, height: 0 });

const compact = computed(() => width.value < 560);
const height = computed(() => (compact.value ? 190 : 250));
const LABEL_GAP = 12;

const chart = computed(() => {
  const points = props.series;
  const left = compact.value ? 34 : 44;
  const right = compact.value ? 8 : 96;
  const top = 12;
  const bottom = 24;
  const plotWidth = Math.max(width.value - left - right, 1);
  const plotHeight = height.value - top - bottom;

  const next = nextLevel(props.levels);
  const highest = Math.max(
    1,
    ...points.map((point) => point.value),
    next?.value ?? props.levels.at(-1)?.value ?? 1,
  );
  const ceiling = highest * 1.1;
  const x = (index: number) =>
    left + (index * plotWidth) / Math.max(points.length - 1, 1);
  const y = (value: number) => top + (1 - value / ceiling) * plotHeight;

  const indexOfDay = new Map(points.map((point, index) => [point.date, index]));

  let path = "";
  let previous: number | null = null;
  points.forEach((point, index) => {
    if (props.step && previous !== null) path += `L${x(index)} ${y(previous)}`;
    path += `${path ? "L" : "M"}${x(index)} ${y(point.value)}`;
    previous = point.value;
  });
  const first = points[0];
  const last = points.at(-1);
  const area =
    first && last
      ? `${path}L${x(points.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z`
      : "";

  /* Highest label first: one that would sit on its neighbour is left out. */
  const reached = props.levels
    .filter((level) => level.reachedOn !== null && level.value <= ceiling)
    .map((level) => ({
      value: level.value,
      y: y(level.value),
      text: shortLevel(level.value, locale.value),
      date: formatIsoDay(level.reachedOn!, locale.value),
      dot:
        indexOfDay.has(level.reachedOn!) && points.length > 0
          ? { x: x(indexOfDay.get(level.reachedOn!)!) }
          : null,
    }));
  let lastLabelY = Infinity;
  const marked = [...reached].reverse().map((level) => {
    const showLabel = lastLabelY - level.y >= LABEL_GAP;
    if (showLabel) lastLabelY = level.y;
    return { ...level, showLabel };
  });

  const nextMark = next
    ? { y: y(next.value), text: shortLevel(next.value, locale.value) }
    : null;

  const ticks = tickIndexes(points.length, xTickCount(plotWidth)).map(
    (index) => ({
      x: x(index),
      label: formatAxisDay(points[index]!.date, locale.value),
    }),
  );

  const crossedToday =
    last !== undefined &&
    props.levels.some((level) => level.reachedOn === last.date);

  return {
    left,
    right: left + plotWidth,
    zero: y(0),
    path,
    area,
    marked,
    nextMark,
    ticks,
    end:
      last && !crossedToday
        ? { x: x(points.length - 1), y: y(last.value) }
        : null,
  };
});
</script>

<template>
  <div ref="frame" class="mt-[18px] w-full min-w-0">
    <svg
      width="100%"
      :height="height"
      :viewBox="`0 0 ${width} ${height}`"
      class="block overflow-visible text-[12px]"
      role="img"
      :aria-label="summary"
    >
      <line
        :x1="chart.left"
        :x2="chart.right"
        :y1="chart.zero"
        :y2="chart.zero"
        class="stroke-grid"
      />
      <text
        :x="chart.left - 8"
        :y="chart.zero + 4"
        text-anchor="end"
        class="fill-fg-2"
      >
        0
      </text>

      <g v-for="level in chart.marked" :key="level.value">
        <line
          :x1="chart.left"
          :x2="chart.right"
          :y1="level.y"
          :y2="level.y"
          class="stroke-amber opacity-70"
        />
        <text
          v-if="level.showLabel"
          :x="chart.left - 8"
          :y="level.y + 4"
          text-anchor="end"
          class="fill-amber"
        >
          {{ level.text }}
        </text>
        <text
          v-if="level.showLabel && !compact"
          :x="chart.right + 10"
          :y="level.y + 4"
          class="fill-amber"
        >
          {{ level.date }}
        </text>
      </g>

      <template v-if="chart.nextMark">
        <line
          :x1="chart.left"
          :x2="chart.right"
          :y1="chart.nextMark.y"
          :y2="chart.nextMark.y"
          class="stroke-chart-guide"
          stroke-dasharray="4 5"
        />
        <text
          :x="chart.left - 8"
          :y="chart.nextMark.y + 4"
          text-anchor="end"
          class="fill-fg"
        >
          {{ chart.nextMark.text }}
        </text>
      </template>

      <path :d="chart.area" class="fill-blue opacity-[0.08]" />
      <path
        :d="chart.path"
        fill="none"
        class="stroke-blue"
        stroke-width="2"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
      <template v-for="level in chart.marked" :key="`dot-${level.value}`">
        <circle
          v-if="level.dot"
          :cx="level.dot.x"
          :cy="level.y"
          r="5"
          class="fill-amber stroke-card"
          stroke-width="2"
        />
      </template>
      <circle
        v-if="chart.end"
        :cx="chart.end.x"
        :cy="chart.end.y"
        r="4.5"
        class="fill-blue stroke-card"
        stroke-width="2"
      />

      <text
        v-for="tick in chart.ticks"
        :key="tick.x"
        :x="tick.x"
        :y="height - 4"
        text-anchor="middle"
        class="fill-fg-2"
      >
        {{ tick.label }}
      </text>
    </svg>
  </div>
</template>
