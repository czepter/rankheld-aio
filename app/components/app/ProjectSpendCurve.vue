<script setup lang="ts">
/* Units added up over a period: the running total so far, the period before
   dashed behind it, and for a month the dotted way to where it should end.
   Lines are drawn in a unit square and stretched, so the chart follows its
   width without measuring it; every text sits on top as plain HTML. */
import { computed } from "vue";

import { axisFor, spreadLabels } from "~/utils/spend-chart";

const props = defineProps<{
  /** Running total per position so far. */
  current: readonly number[];
  /** Running total of the period before, laid over by position. */
  previous: readonly number[];
  /** Positions on the horizontal axis, e.g. the days of the month. */
  length: number;
  forecast: number | null;
  /** Labels under the axis, by position (starting at 0). */
  ticks: readonly { index: number; label: string }[];
  previousLabel: string;
  forecastLabel: string;
  /** Names the chart for assistive technology. */
  label: string;
}>();

const { count } = useMoney();

const reach = computed(() =>
  Math.max(
    props.current.at(-1) ?? 0,
    props.previous.at(-1) ?? 0,
    props.forecast ?? 0,
  ),
);
const axis = computed(() => axisFor(reach.value));

const x = (index: number) => (index / Math.max(props.length - 1, 1)) * 100;
const y = (value: number) => (value / axis.value.max) * 100;
const points = (values: readonly number[]) =>
  values.map((value, index) => `${x(index)},${100 - y(value)}`).join(" ");

const currentTotal = computed(() => props.current.at(-1) ?? 0);
const dot = computed(() => ({
  left: x(props.current.length - 1),
  bottom: y(currentTotal.value),
}));

const closing = computed(() => {
  const entries: { text: string; value: number; ink: string }[] = [];
  if (props.forecast !== null) {
    entries.push({
      text: props.forecastLabel,
      value: props.forecast,
      ink: "text-blue-ink",
    });
  }
  if (props.previous.length > 0) {
    entries.push({
      text: props.previousLabel,
      value: props.previous.at(-1) ?? 0,
      ink: "text-fg-2",
    });
  }
  /* Two lines of text are about a sixth of the plot high. */
  const at = spreadLabels(
    entries.map((entry) => y(entry.value)),
    18,
  );
  return entries.map((entry, index) => ({ ...entry, bottom: at[index]! }));
});
</script>

<template>
  <div
    class="relative h-56 pb-6 pl-11 sm:pr-28 max-sm:pr-3 max-sm:pl-9"
    role="img"
    :aria-label="label"
  >
    <div class="relative h-full">
      <div
        v-for="tick in axis.ticks"
        :key="tick"
        class="absolute inset-x-0 border-t border-line-soft"
        :style="{ bottom: `${(tick / axis.max) * 100}%` }"
      >
        <span
          class="absolute right-full -translate-y-1/2 pr-2 text-[11px] text-fg-3 tabular-nums"
          >{{ count(tick) }}</span
        >
      </div>

      <svg
        class="absolute inset-0 size-full overflow-visible"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline
          v-if="previous.length > 1"
          :points="points(previous)"
          fill="none"
          stroke="var(--chart-mark)"
          stroke-width="1.6"
          stroke-dasharray="5 4"
          vector-effect="non-scaling-stroke"
        />
        <line
          v-if="forecast !== null"
          :x1="dot.left"
          :y1="100 - dot.bottom"
          x2="100"
          :y2="100 - y(forecast)"
          stroke="var(--blue)"
          stroke-width="2"
          stroke-dasharray="1 5"
          stroke-linecap="round"
          vector-effect="non-scaling-stroke"
        />
        <polygon
          :points="`0,100 ${points(current)} ${dot.left},100`"
          fill="var(--blue)"
          opacity=".12"
        />
        <polyline
          :points="points(current)"
          fill="none"
          stroke="var(--blue)"
          stroke-width="2.4"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
      </svg>

      <span
        class="absolute size-[9px] -translate-x-1/2 translate-y-1/2 rounded-full bg-blue"
        :style="{ left: `${dot.left}%`, bottom: `${dot.bottom}%` }"
        aria-hidden="true"
      />
      <span
        class="absolute mb-3 -translate-x-full pr-2 text-[12.5px] font-medium text-fg tabular-nums"
        :style="{ left: `${dot.left}%`, bottom: `${dot.bottom}%` }"
        aria-hidden="true"
        >{{ count(currentTotal) }}</span
      >

      <div
        v-for="entry in closing"
        :key="entry.text"
        class="absolute left-full translate-y-1/2 pl-2.5 text-[12.5px] leading-[15px] whitespace-nowrap max-sm:hidden"
        :class="entry.ink"
        :style="{ bottom: `${entry.bottom}%` }"
      >
        {{ entry.text }}
        <div class="font-medium tabular-nums">{{ count(entry.value) }}</div>
      </div>

      <span
        v-for="tick in ticks"
        :key="tick.index"
        class="absolute top-full mt-1.5 -translate-x-1/2 text-[11px] whitespace-nowrap text-fg-3"
        :style="{ left: `${x(tick.index)}%` }"
        aria-hidden="true"
        >{{ tick.label }}</span
      >
    </div>
  </div>
</template>
