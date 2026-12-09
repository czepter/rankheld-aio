<script setup lang="ts">
import type { RhKpiItem } from "~/utils/rh-types";

/* One card with the page's headline numbers, separated by hairlines. The
   numbers are static: the chart has its own metric switch. A page whose cells
   look different fills the `cells` slot and names their number. */
const props = withDefaults(
  defineProps<{ items?: RhKpiItem[]; cells?: number }>(),
  { items: () => [], cells: undefined },
);

/* Relative to the tallest bar; a month without searches stays a sliver. */
const barHeight = (bars: Array<{ value: number }>, value: number) => {
  const max = Math.max(...bars.map((bar) => bar.value), 0);
  return max > 0 ? Math.max((value / max) * 100, 4) : 4;
};

const columns = computed(() =>
  Math.min(Math.max(props.cells ?? props.items.length, 1), 6),
);
</script>

<template>
  <RhCard v-if="items.length > 0 || cells">
    <dl class="rh-kpi-strip" :style="{ '--rh-kpi-columns': columns }">
      <slot name="cells">
        <RhKpi
          v-for="item in items"
          :key="item.key"
          :label="item.label"
          :value="item.value"
          :unit="item.unit"
          :change="item.change"
          :tone="item.tone"
          :note="item.note"
        >
          <template v-if="item.bars && item.bars.length > 0" #default>
            <div
              class="mt-2 flex h-[26px] items-end gap-[3px]"
              aria-hidden="true"
              data-kpi-bars
            >
              <i
                v-for="(bar, index) in item.bars"
                :key="index"
                class="min-h-[2px] flex-1 rounded-[2px]"
                :class="bar.current ? 'bg-blue' : 'bg-blue/30'"
                :style="{ height: `${barHeight(item.bars, bar.value)}%` }"
              />
            </div>
          </template>
        </RhKpi>
      </slot>
    </dl>
    <slot />
  </RhCard>
</template>

<style scoped>
.rh-kpi-strip {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  row-gap: 20px;
}

.rh-kpi-strip > :deep(*) {
  padding: 2px 16px;
  border-left: 1px solid var(--line);
}

.rh-kpi-strip > :deep(:nth-child(2n + 1)) {
  border-left: 0;
  padding-left: 0;
}

@media (min-width: 1280px) {
  .rh-kpi-strip {
    grid-template-columns: repeat(var(--rh-kpi-columns), minmax(0, 1fr));
  }

  .rh-kpi-strip > :deep(*),
  .rh-kpi-strip > :deep(:nth-child(2n + 1)) {
    padding: 2px 22px;
    border-left: 1px solid var(--line);
  }

  .rh-kpi-strip > :deep(:first-child) {
    border-left: 0;
    padding-left: 0;
  }
}
</style>
