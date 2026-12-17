<script setup lang="ts">
/* Stacked columns of units, one per day or month, split by feature. The column
   under the pointer (or focus) is named in a card; the others step back. */
import { computed, ref } from "vue";

import {
  axisFor,
  type SpendColumn,
  type SpendSeries,
} from "~/utils/spend-chart";

const props = defineProps<{
  columns: readonly SpendColumn[];
  series: readonly SpendSeries[];
  /** Names the chart for assistive technology. */
  label: string;
}>();

const { count, units } = useMoney();

const axis = computed(() =>
  axisFor(Math.max(...props.columns.map((column) => column.calls), 0)),
);

/* Narrower gaps the more columns there are. A handful of columns (months) are
   fewer and wider: they get a bar of their own width in the middle. */
const airy = computed(() => props.columns.length <= 12);
const gap = computed(() =>
  airy.value
    ? "items-center"
    : props.columns.length > 31
      ? "px-px"
      : "px-[3px] max-sm:px-px",
);

const segments = (column: SpendColumn) =>
  props.series
    .filter((entry) => (column.byFeature[entry.feature] ?? 0) > 0)
    .map((entry) => ({
      feature: entry.feature,
      color: entry.color,
      height: ((column.byFeature[entry.feature] ?? 0) / axis.value.max) * 100,
    }));

const active = ref<number | null>(null);
const open = computed(() =>
  active.value === null ? null : (props.columns[active.value] ?? null),
);

/* The card sits beside the column, on the side with more room, and never
   leaves the plot. It is 13rem wide. */
const cardStyle = computed(() => {
  if (active.value === null) return {};
  const centre = ((active.value + 0.5) / props.columns.length) * 100;
  const left =
    centre <= 50
      ? `calc(${centre}% + 14px)`
      : `calc(${centre}% - 14px - 13rem)`;
  return { left: `clamp(0px, ${left}, calc(100% - 13rem))` };
});

const rows = computed(() =>
  open.value
    ? props.series
        .filter((entry) => (open.value!.byFeature[entry.feature] ?? 0) > 0)
        .map((entry) => ({
          ...entry,
          value: count(open.value!.byFeature[entry.feature] ?? 0),
        }))
    : [],
);

const toggle = (index: number) => {
  active.value = active.value === index ? null : index;
};
</script>

<template>
  <div class="pl-11 max-sm:pl-9" @mouseleave="active = null">
    <div class="relative h-44">
      <div
        v-for="tick in axis.ticks"
        :key="tick"
        class="absolute inset-x-0 border-t border-line-soft"
        :style="{ bottom: `${(tick / axis.max) * 100}%` }"
        aria-hidden="true"
      >
        <span
          class="absolute right-full -translate-y-1/2 pr-2 text-[11px] text-fg-3 tabular-nums"
          >{{ count(tick) }}</span
        >
      </div>

      <ul class="absolute inset-0 flex items-end" :aria-label="label">
        <li
          v-for="(column, index) in columns"
          :key="column.key"
          tabindex="0"
          :aria-label="`${column.title}: ${units(column.calls)}`"
          class="flex h-full min-w-0 flex-1 cursor-default flex-col-reverse outline-none"
          :class="gap"
          @mouseenter="active = index"
          @focus="active = index"
          @blur="active = null"
          @click="toggle(index)"
        >
          <span
            v-for="part in segments(column)"
            :key="part.feature"
            class="block transition-opacity first:rounded-b-[2px] last:rounded-t-[3px]"
            :class="active !== null && active !== index ? 'opacity-45' : ''"
            :style="{
              height: `calc(${part.height}% - 1px)`,
              width: airy ? '52%' : '100%',
              maxWidth: airy ? '88px' : undefined,
              minHeight: '2px',
              marginTop: '1px',
              backgroundColor: part.color,
            }"
          />
        </li>
      </ul>

      <div
        v-if="open"
        class="pointer-events-none absolute top-1 z-10 w-52 rounded-md border border-overlay-line bg-overlay px-3 py-2.5 text-[13px] [box-shadow:var(--overlay-shadow)]"
        :style="cardStyle"
      >
        <div class="mb-1 font-medium text-fg">
          {{ open.title }} · {{ units(open.calls) }}
        </div>
        <div
          v-for="row in rows"
          :key="row.feature"
          class="flex items-center text-fg-2"
        >
          <span
            class="mr-2 size-[9px] shrink-0 rounded-[3px]"
            :style="{ backgroundColor: row.color }"
          />
          {{ row.label }}
          <span class="ml-auto pl-3 text-fg tabular-nums">{{ row.value }}</span>
        </div>
      </div>
    </div>

    <ul class="flex" aria-hidden="true">
      <li
        v-for="column in columns"
        :key="column.key"
        class="relative h-6 min-w-0 flex-1"
      >
        <span
          v-if="column.label"
          class="absolute top-1.5 left-1/2 -translate-x-1/2 text-[11px] whitespace-nowrap text-fg-3"
          >{{ column.label }}</span
        >
      </li>
    </ul>
  </div>
</template>
