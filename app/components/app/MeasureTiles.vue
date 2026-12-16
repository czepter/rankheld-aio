<script setup lang="ts">
import { measureKpis, DONE_TILE } from "~/utils/measure-tiles";
import type { MeasureTileCounts } from "~/utils/measures";

/* Offen, In Arbeit and Vorgeschlagen only repeat the list below, so they are
   static; "Erledigt" opens the panel of the default slot. */
const props = defineProps<{
  counts: MeasureTileCounts;
  effect: { percent: number } | null;
  /** Whether "Erledigt" has anything to show. */
  canOpen: boolean;
}>();

const open = defineModel<boolean>("open", { required: true });

const { t, locale } = useI18n();
const items = computed(() =>
  measureKpis(t, props.counts, props.effect, locale.value, props.canOpen),
);
const selected = computed({
  get: () => (open.value ? DONE_TILE : null),
  set: (value) => {
    open.value = value === DONE_TILE;
  },
});
</script>

<template>
  <RhDetailKpiStrip v-model:selected="selected" :items="items">
    <slot v-if="open && canOpen" />
  </RhDetailKpiStrip>
</template>
