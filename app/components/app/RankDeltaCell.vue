<script setup lang="ts">
import { computed } from "vue";
import { formatTrendChange, metricChangeTone } from "~/utils/prototype-format";

const props = defineProps<{
  change: number | null;
  /**
   * Flip the colour for metrics where a falling number is the good news
   * (LCP seconds, error counts). Off by default: rank/position deltas in this
   * app are already signed for improvement (previousRank - currentRank, see
   * server/services/serp/list.ts) — positive = better — so flipping them
   * would render an improving rank as red.
   */
  lowerIsBetter?: boolean;
  /** Unit label after the number, e.g. "Plätze" or "s LCP". */
  suffix?: string;
  /** The language of the number; German without it. */
  locale?: string;
}>();

const tone = computed(() =>
  metricChangeTone(props.change ?? undefined, {
    lowerIsBetter: props.lowerIsBetter,
  }),
);
const label = computed(() => {
  const formatted = formatTrendChange(props.change, props.locale ?? "de");
  return props.suffix && props.change !== null
    ? `${formatted} ${props.suffix}`
    : formatted;
});

const toneClass: Record<string, string> = {
  default: "text-muted-foreground",
  success: "text-success",
  danger: "text-destructive",
  warning: "text-warning",
};
</script>

<template>
  <span class="tabular-nums text-xs font-medium" :class="toneClass[tone]">{{
    label
  }}</span>
</template>
