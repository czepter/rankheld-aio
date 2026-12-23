<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import type { NoteMark } from "~/utils/overview-notes";
import {
  barPath,
  countTicks,
  fittingTicks,
  markIndex,
  placeBarLabel,
  RH_SERIES_COLOR,
  rovingIndex,
  scaleY,
  type RhSeriesColor,
} from "~/utils/rh-chart";
import { localeTag } from "~~/shared/utils/locale-tag";

/*
 * Bars over categories, stacked bottom up in the order of `series`. One series
 * gives plain category bars. The bars show; they do not lead anywhere.
 */
const props = withDefaults(
  defineProps<{
    categories: Array<{
      key: string;
      /** The x label. */
      label: string;
      /** Read out and shown on hover and focus: the values, or why none. */
      text: string;
      /** One value per series; null is a gap, which draws no bar. */
      values: number[] | null;
    }>;
    series: Array<{ key: string; color: RhSeriesColor }>;
    /** Notes, placed on the category whose key is their date. */
    marks?: NoteMark[];
    /** What the chart shows, the name of the group of bars. */
    summary: string;
    height?: number;
    /** The language of the numbers on the y axis. */
    locale?: string;
  }>(),
  { height: 236, marks: () => [], locale: "de" },
);

const frame = ref<HTMLElement | null>(null);
/* The initial width is what the server renders with. */
const { width } = useElementSize(frame, { width: 520, height: 0 });

const format = (value: number) => value.toLocaleString(localeTag(props.locale));

/* The bars are one tab stop: Tab enters on the bar used last (at first the
   last one), arrows, Home and End move along the categories. */
const lastUsed = ref<number | null>(null);
const focused = ref<number | null>(null);
const tabStop = computed(() => {
  const last = props.categories.length - 1;
  return Math.min(lastUsed.value ?? last, last);
});

const onFocus = (index: number) => {
  focused.value = index;
  lastUsed.value = index;
};

const onKey = (event: KeyboardEvent, index: number) => {
  const next = rovingIndex(index, event.key, props.categories.length);
  if (next === null) return;
  event.preventDefault();
  frame.value?.querySelector<SVGGElement>(`[data-bar="${next}"]`)?.focus();
};

const right = 8;
const bottom = 28;

const total = (values: number[] | null) =>
  (values ?? []).reduce((sum, value) => sum + value, 0);

const chart = computed(() => {
  const top = props.marks.length > 0 ? 22 : 8;
  const plot = { top, height: props.height - top - bottom };
  const ticks = countTicks(
    Math.max(0, ...props.categories.map((entry) => total(entry.values))),
  );
  const domain = { min: 0, max: ticks.at(-1)! };
  const left = Math.max(
    34,
    Math.max(...ticks.map((tick) => format(tick).length)) * 7 + 14,
  );
  const plotWidth = Math.max(width.value - left - right, 1);
  const step = plotWidth / Math.max(props.categories.length, 1);
  const barWidth = Math.max(2, step * 0.62);
  const centre = (index: number) => left + (index + 0.5) * step;
  const baseline = plot.top + plot.height;

  const bars = props.categories.map((category, index) => {
    let sum = 0;
    const segments = (category.values ?? []).flatMap((value, series) => {
      if (value <= 0) return [];
      const from = scaleY(sum, domain, plot);
      sum += value;
      const height = Math.max(1.5, from - scaleY(sum, domain, plot));
      return [
        {
          key: props.series[series]!.key,
          color: RH_SERIES_COLOR[props.series[series]!.color],
          y: from - height,
          height,
        },
      ];
    });

    return {
      ...category,
      centre: centre(index),
      x: centre(index) - barWidth / 2,
      slotX: left + index * step,
      segments,
      /* Measured and zero: a sliver on the axis, unlike a gap. */
      zero: category.values !== null && segments.length === 0,
      top: segments.at(-1)?.y ?? baseline,
    };
  });

  /* As many x labels as fit, thinned evenly. A label that would leave the
     drawing is aligned to its edge. */
  const labelWidth =
    Math.max(1, ...props.categories.map((entry) => entry.label.length)) * 7;

  const keys = props.categories.map((entry) => entry.key);
  const marks = props.marks.flatMap((mark) => {
    const index = markIndex(mark.date, keys);
    return index === null ? [] : [{ ...mark, x: centre(index) }];
  });

  return {
    plot,
    left,
    plotWidth,
    step,
    barWidth,
    baseline,
    bars,
    marks,
    grid: ticks.map((tick) => ({ tick, y: scaleY(tick, domain, plot) })),
    xTicks: fittingTicks(props.categories.length, step, labelWidth + 6).map(
      (index) => {
        const x = centre(index);
        const overRight = x + labelWidth / 2 > width.value;
        return {
          key: props.categories[index]!.key,
          label: props.categories[index]!.label,
          x: overRight ? width.value : x,
          anchor: overRight ? "end" : "middle",
        };
      },
    ),
  };
});

/* The native tooltip only appears on hover, so a focused bar shows its text in
   a label of its own, placed by its measured size, clear of both axes. */
const focusedBar = computed(() =>
  focused.value === null ? undefined : chart.value.bars[focused.value],
);

const readoutLabel = ref<HTMLElement | null>(null);
const readoutSize = ref({ width: 0, height: 0 });

watch(
  () => [focusedBar.value?.text, chart.value.plotWidth],
  () => {
    const box = readoutLabel.value?.getBoundingClientRect();
    if (box) readoutSize.value = { width: box.width, height: box.height };
  },
  { flush: "post" },
);

const readout = computed(() => {
  const bar = focusedBar.value;
  if (!bar) return null;
  const { left, plotWidth, baseline } = chart.value;
  return {
    text: bar.text,
    maxWidth: plotWidth,
    ...placeBarLabel({ centre: bar.centre, top: bar.top }, readoutSize.value, {
      left,
      right: left + plotWidth,
      bottom: baseline,
    }),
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
        :key="tick.key"
        :x="tick.x"
        :y="height - 6"
        :text-anchor="tick.anchor"
        fill="var(--rh-muted)"
      >
        {{ tick.label }}
      </text>

      <RhNoteMarks
        :marks="chart.marks"
        :top="chart.plot.top"
        :bottom="chart.baseline"
      />

      <!-- The whole slot is the hover target, so a gap says why it is one. -->
      <g
        v-for="(bar, index) in chart.bars"
        :key="bar.key"
        class="group outline-none"
        role="img"
        :tabindex="index === tabStop ? 0 : -1"
        :data-bar="index"
        :aria-label="bar.text"
        @focus="onFocus(index)"
        @blur="focused = null"
        @keydown="onKey($event, index)"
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
          v-for="(segment, position) in bar.segments"
          :key="segment.key"
          :d="
            barPath(
              {
                x: bar.x,
                width: chart.barWidth,
                base: segment.y + segment.height,
                tip: segment.y,
              },
              position === bar.segments.length - 1 ? 2 : 0,
            )
          "
          :fill="segment.color"
        />
        <rect
          v-if="bar.zero"
          :x="bar.x"
          :y="chart.baseline - 2"
          :width="chart.barWidth"
          height="2"
          fill="var(--chart-guide)"
          data-zero-bar
        />
      </g>
    </svg>

    <!-- The bar's own label already says this to a screen reader. -->
    <p
      v-if="readout"
      ref="readoutLabel"
      class="pointer-events-none absolute z-10 w-max rounded-md border border-overlay-line bg-overlay px-2 py-1 text-[12.5px] text-fg shadow-md"
      :style="{
        left: `${readout.left}px`,
        top: `${readout.top}px`,
        maxWidth: `${readout.maxWidth}px`,
      }"
      aria-hidden="true"
      data-chart-readout
    >
      {{ readout.text }}
    </p>
  </div>
</template>
