<script setup lang="ts">
import type { KpiChart } from "~/utils/rh-types";

/* Small bars under a KPI number, oldest first. The numbers are in the tile or
   the chart next to it, so the bars are hidden from assistive technology; a
   label is the hover text with the exact value. */
const props = defineProps<{ bars: NonNullable<KpiChart["bars"]> }>();

/* Relative to the tallest bar; a month without searches stays a sliver. */
const barHeight = (value: number) => {
  const max = Math.max(...props.bars.map((bar) => bar.value), 0);
  return max > 0 ? Math.max((value / max) * 100, 4) : 4;
};

/* Many bars need the width more than the gap. */
const gapClass = computed(() =>
  props.bars.length > 20 ? "gap-px" : "gap-[3px]",
);
</script>

<template>
  <div
    class="mt-2 flex h-[26px] items-end"
    :class="gapClass"
    aria-hidden="true"
    data-kpi-bars
  >
    <i
      v-for="(bar, index) in bars"
      :key="index"
      class="min-h-[2px] flex-1 rounded-t-[2px]"
      :class="bar.current ? 'bg-blue' : 'bg-blue/30'"
      :style="{ height: `${barHeight(bar.value)}%` }"
      :title="bar.label"
    />
  </div>
</template>
