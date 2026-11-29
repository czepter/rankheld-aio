<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import type { NoteMark } from "~/utils/overview-notes";
import {
  countTicks,
  formatAxisDay,
  markIndex,
  RH_SERIES_COLOR,
  scaleY,
  tickIndexes,
} from "~/utils/rh-chart";

const props = withDefaults(
  defineProps<{
    /** One entry per day of the axis; null is a day without data. */
    points: Array<{ date: string; value: number | null }>;
    marks?: NoteMark[];
    /** What the bars count, for the hover text. */
    unit: string;
    /** What the chart shows, read out in place of the drawing. */
    summary: string;
    height?: number;
  }>(),
  { marks: () => [], height: 236 },
);

const emit = defineEmits<{ select: [date: string] }>();

const frame = ref<HTMLElement | null>(null);
/* The initial width is what the server renders with. */
const { width } = useElementSize(frame, { width: 520, height: 0 });

const format = (value: number) => value.toLocaleString("de-DE");

const left = 46;
const right = 8;
const bottom = 28;

const chart = computed(() => {
  const top = props.marks.length > 0 ? 22 : 8;
  const plot = { top, height: props.height - top - bottom };
  const plotWidth = Math.max(width.value - left - right, 1);
  const ticks = countTicks(
    Math.max(0, ...props.points.map((point) => point.value ?? 0)),
  );
  const domain = { min: 0, max: ticks.at(-1)! };
  const step = plotWidth / Math.max(props.points.length, 1);
  const barWidth = Math.max(2, step * 0.62);
  const centre = (index: number) => left + (index + 0.5) * step;
  const days = props.points.map((point) => point.date);

  return {
    plot,
    plotWidth,
    step,
    barWidth,
    grid: ticks.map((tick) => ({
      tick,
      y: scaleY(tick, domain, plot),
    })),
    bars: props.points.map((point, index) => {
      const y = scaleY(point.value ?? 0, domain, plot);
      return {
        ...point,
        x: centre(index) - barWidth / 2,
        slotX: left + index * step,
        y,
        height: point.value ? Math.max(1.5, plot.top + plot.height - y) : 0,
        text: `${formatAxisDay(point.date)}: ${
          point.value === null
            ? "keine Daten"
            : `${format(point.value)} ${props.unit}`
        }`,
      };
    }),
    xTicks: tickIndexes(days.length).map((index) => ({
      x: centre(index),
      label: formatAxisDay(days[index]!),
    })),
    marks: props.marks.flatMap((mark) => {
      const index = markIndex(mark.date, days);
      return index === null ? [] : [{ ...mark, x: centre(index) }];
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
          :x1="left"
          :x2="left + chart.plotWidth"
          :y1="line.y"
          :y2="line.y"
          stroke="var(--grid)"
        />
        <text
          :x="left - 10"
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

      <!-- The whole day slot is the target, so a small or empty day can still
           be hovered and opened. -->
      <g
        v-for="bar in chart.bars"
        :key="bar.date"
        class="group cursor-pointer outline-none"
        tabindex="0"
        :aria-label="bar.text"
        @click="emit('select', bar.date)"
        @keydown.enter="emit('select', bar.date)"
        @keydown.space.prevent="emit('select', bar.date)"
      >
        <title>{{ bar.text }}</title>
        <rect
          :x="bar.slotX"
          :y="chart.plot.top"
          :width="chart.step"
          :height="chart.plot.height"
          class="fill-transparent group-hover:fill-fg/5 group-focus-visible:fill-fg/10"
        />
        <rect
          v-if="bar.height > 0"
          :x="bar.x"
          :y="bar.y"
          :width="chart.barWidth"
          :height="bar.height"
          rx="2"
          :fill="RH_SERIES_COLOR.blue"
        />
      </g>
    </svg>
  </div>
</template>
