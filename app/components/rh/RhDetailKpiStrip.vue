<script setup lang="ts">
import type { RhKpiItem } from "~/utils/rh-types";

/* One card with the page's headline numbers, separated by hairlines. With
   `v-model:selected` bound, a tile that names a chart `metric` opens it: the
   card grows downwards with what the default slot shows for that metric, and a
   second click on the tile closes it again. The other tiles stay static. A page
   whose cells look different fills the `cells` slot and names their number.
   `fit` is for a page without the app's sidebar: the strip becomes one row by
   its own width instead of the window's. */
const props = withDefaults(
  defineProps<{ items?: RhKpiItem[]; cells?: number; fit?: boolean }>(),
  { items: () => [], cells: undefined, fit: false },
);

/* Bound means the parent passed a value, null while nothing is open; a model
   without one stays inert. */
const selected = defineModel<string | null | undefined>("selected", {
  default: undefined,
});

const { t } = useI18n();
const pickable = (item: RhKpiItem) =>
  selected.value !== undefined && item.metric !== undefined;
const toggle = (metric: string | undefined) => {
  selected.value = selected.value === metric ? null : metric;
};

const columns = computed(() =>
  Math.min(Math.max(props.cells ?? props.items.length, 1), 6),
);
</script>

<template>
  <RhCard
    v-if="items.length > 0 || cells || $slots.default"
    :class="{ 'rh-kpi-fit': fit }"
  >
    <dl
      v-if="items.length > 0 || cells"
      class="rh-kpi-strip"
      :style="{ '--rh-kpi-columns': columns }"
    >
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
          :selectable="pickable(item)"
          :selected="item.metric !== undefined && item.metric === selected"
          :select-label="
            item.selectLabel ??
            t('detail.kpi.showInChart', { label: item.label })
          "
          @select="toggle(item.metric)"
        >
          <RhKpiChart
            :spark="item.spark"
            :spark-inverted="item.sparkInverted"
            :meter="item.meter"
            :bars="item.bars"
          />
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

/* What a tile opened, set off from the numbers above it. */
.rh-kpi-strip ~ :deep([data-detail-panel]) {
  margin-top: 20px;
  padding-top: 20px;
  border-top: 1px solid var(--line);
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

.rh-kpi-fit {
  container-type: inline-size;
}

/* The same row as above, asked of the card instead of the window. */
@container (min-width: 640px) {
  .rh-kpi-fit .rh-kpi-strip {
    grid-template-columns: repeat(var(--rh-kpi-columns), minmax(0, 1fr));
  }

  .rh-kpi-fit .rh-kpi-strip > :deep(*),
  .rh-kpi-fit .rh-kpi-strip > :deep(:nth-child(2n + 1)) {
    padding: 2px 22px;
    border-left: 1px solid var(--line);
  }

  .rh-kpi-fit .rh-kpi-strip > :deep(:first-child) {
    border-left: 0;
    padding-left: 0;
  }
}
</style>
