<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import type { NoteMark } from "~/utils/overview-notes";
import {
  barPath,
  countTicks,
  formatAxisDay,
  markIndex,
  placeBarLabel,
  RH_SERIES_COLOR,
  rovingIndex,
  scaleY,
  tickIndexes,
} from "~/utils/rh-chart";
import { localeTag } from "~~/shared/utils/locale-tag";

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
    /** False where a day leads nowhere, so a bar is not announced as a link. */
    selectable?: boolean;
    /** The language of the dates and numbers. */
    locale?: string;
    /** Said for a day without a value. */
    noData?: string;
  }>(),
  {
    marks: () => [],
    height: 236,
    selectable: true,
    locale: "de",
    noData: undefined,
  },
);

const emit = defineEmits<{ select: [date: string] }>();

const { t } = useI18n();

const frame = ref<HTMLElement | null>(null);
/* The initial width is what the server renders with. */
const { width } = useElementSize(frame, { width: 520, height: 0 });

const format = (value: number) => value.toLocaleString(localeTag(props.locale));

/* The bars are one tab stop: Tab enters on the bar used last (at first the
   newest day), arrows, Home and End move along the days. */
const lastUsed = ref<number | null>(null);
const focused = ref<number | null>(null);
const tabStop = computed(() => {
  const newest = props.points.length - 1;
  return Math.min(lastUsed.value ?? newest, newest);
});

const onFocus = (index: number) => {
  focused.value = index;
  lastUsed.value = index;
};

const onKey = (event: KeyboardEvent, index: number) => {
  const next = rovingIndex(index, event.key, props.points.length);
  if (next === null) return;
  event.preventDefault();
  frame.value?.querySelector<SVGGElement>(`[data-bar="${next}"]`)?.focus();
};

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
        text: `${formatAxisDay(point.date, props.locale)}: ${
          point.value === null
            ? (props.noData ?? t("common.noData"))
            : `${format(point.value)} ${props.unit}`
        }`,
      };
    }),
    xTicks: tickIndexes(days.length).map((index) => ({
      x: centre(index),
      label: formatAxisDay(days[index]!, props.locale),
    })),
    marks: props.marks.flatMap((mark) => {
      const index = markIndex(mark.date, days);
      return index === null ? [] : [{ ...mark, x: centre(index) }];
    }),
  };
});
/* The native tooltip only appears on hover, so a focused bar shows its day and
   value in a label of its own. It is placed by its measured size, clear of both
   axes. */
const focusedBar = computed(() =>
  focused.value === null ? undefined : chart.value.bars[focused.value],
);

const readoutLabel = ref<HTMLElement | null>(null);
const readoutSize = ref({ width: 0, height: 0 });

/* Measured right after the text is in the DOM, so the label is never left at a
   position computed for another size (a ResizeObserver reports later). */
watch(
  () => focusedBar.value?.text,
  () => {
    const box = readoutLabel.value?.getBoundingClientRect();
    if (box) readoutSize.value = { width: box.width, height: box.height };
  },
  { flush: "post" },
);

const readout = computed(() => {
  const bar = focusedBar.value;
  if (!bar) return null;
  const { plot, plotWidth, barWidth } = chart.value;
  return {
    text: bar.text,
    ...placeBarLabel(
      { centre: bar.x + barWidth / 2, top: bar.y },
      readoutSize.value,
      { left, right: left + plotWidth, bottom: plot.top + plot.height },
    ),
  };
});
</script>

<template>
  <div ref="frame" class="relative w-full min-w-0">
    <svg
      width="100%"
      :height="height"
      :viewBox="`0 0 ${width} ${height}`"
      class="block overflow-visible text-[12px]"
      role="group"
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
        v-for="(bar, index) in chart.bars"
        :key="bar.date"
        class="group outline-none"
        :class="selectable ? 'cursor-pointer' : ''"
        :role="selectable ? 'link' : 'img'"
        :tabindex="index === tabStop ? 0 : -1"
        :data-bar="index"
        :aria-label="bar.text"
        @click="emit('select', bar.date)"
        @focus="onFocus(index)"
        @blur="focused = null"
        @keydown="onKey($event, index)"
        @keydown.enter="emit('select', bar.date)"
      >
        <title>{{ bar.text }}</title>
        <rect
          :x="bar.slotX"
          :y="chart.plot.top"
          :width="chart.step"
          :height="chart.plot.height"
          class="fill-transparent group-hover:fill-fg/5 group-focus-visible:fill-fg/10 group-focus-visible:stroke-ring"
        />
        <path
          v-if="bar.height > 0"
          :d="
            barPath({
              x: bar.x,
              width: chart.barWidth,
              base: bar.y + bar.height,
              tip: bar.y,
            })
          "
          :fill="RH_SERIES_COLOR.blue"
        />
      </g>
    </svg>

    <!-- The bar's own label already says this to a screen reader. -->
    <p
      v-if="readout"
      ref="readoutLabel"
      class="pointer-events-none absolute z-10 rounded-md border border-overlay-line bg-overlay px-2 py-1 text-[12.5px] whitespace-nowrap text-fg shadow-md"
      :style="{ left: `${readout.left}px`, top: `${readout.top}px` }"
      aria-hidden="true"
      data-chart-readout
    >
      {{ readout.text }}
    </p>
  </div>
</template>
