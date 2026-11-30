<script setup lang="ts">
import type { DeltaTone } from "~/utils/rh-delta";

export type RhKpiItem = {
  key: string;
  label: string;
  value: string;
  unit?: string;
  change?: string | null;
  tone?: DeltaTone;
};

/* One card with the page's headline numbers, separated by hairlines. The
   numbers are static: the chart has its own metric switch. */
const props = defineProps<{ items: RhKpiItem[] }>();

const columns = computed(() => Math.min(Math.max(props.items.length, 1), 6));
</script>

<template>
  <RhCard v-if="items.length > 0">
    <dl class="rh-kpi-strip" :style="{ '--rh-kpi-columns': columns }">
      <RhKpi
        v-for="item in items"
        :key="item.key"
        :label="item.label"
        :value="item.value"
        :unit="item.unit"
        :change="item.change"
        :tone="item.tone"
      />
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
