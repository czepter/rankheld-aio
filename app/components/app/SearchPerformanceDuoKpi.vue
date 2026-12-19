<script setup lang="ts">
import { DELTA_TONE_CLASS, type DeltaTone } from "~/utils/rh-delta";

/*
 * A KPI cell that holds one figure per source, for the click rate and the
 * position: they are never combined, so there is no single number. Sits in
 * `RhKpiStrip` like an `RhKpi`.
 */
type Line = {
  value: string;
  unit?: string;
  change: string | null;
  tone: DeltaTone;
};

defineProps<{
  label: string;
  google: Line;
  bing: Line;
  /** Shown beside the Bing line, e.g. "wöchentlich" for a weekly position. */
  bingNote?: string;
}>();
</script>

<template>
  <div class="min-w-0">
    <dt class="text-[13.5px] text-fg-2">{{ label }}</dt>
    <dd
      v-for="line in [
        {
          name: 'google',
          text: $t('searchPerformance.source.google'),
          color: 'text-blue-ink',
          data: google,
        },
        {
          name: 'bing',
          text: $t('searchPerformance.source.bing'),
          color: 'text-orange',
          data: bing,
        },
      ]"
      :key="line.name"
      class="mt-1.5 flex flex-wrap items-baseline gap-x-2"
      :data-source="line.name"
    >
      <span class="w-11 shrink-0 text-[13px]" :class="line.color">{{
        line.text
      }}</span>
      <span class="text-[19px] leading-[1.15] font-medium text-fg">
        {{ line.data.value
        }}<small
          v-if="line.data.unit"
          class="ml-0.5 text-[14px] font-normal text-fg-2"
          >{{ line.data.unit }}</small
        >
      </span>
      <span
        v-if="line.data.change"
        class="text-[13px]"
        :class="DELTA_TONE_CLASS[line.data.tone]"
        >{{ line.data.change }}</span
      >
      <span
        v-if="line.name === 'bing' && bingNote"
        class="text-[13px] text-fg-2"
        >{{ bingNote }}</span
      >
    </dd>
  </div>
</template>
