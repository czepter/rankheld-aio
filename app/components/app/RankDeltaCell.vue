<script setup lang="ts">
import { computed } from "vue";
import { formatTrendChange, metricChangeTone } from "~/utils/prototype-format";

const props = defineProps<{ change: number | null }>();

// `change` is already signed for improvement (previousRank - currentRank,
// see server/services/serp/list.ts) — positive = better. lowerIsBetter would
// flip that a second time and render an improving rank as red.
const tone = computed(() => metricChangeTone(props.change ?? undefined));
const label = computed(() => formatTrendChange(props.change));

const toneClass: Record<string, string> = {
  default: "text-muted-foreground",
  success: "text-success",
  danger: "text-destructive",
  warning: "text-amber-500",
};
</script>

<template>
  <span
    class="font-mono tabular-nums text-xs font-medium"
    :class="toneClass[tone]"
    >{{ label }}</span
  >
</template>
