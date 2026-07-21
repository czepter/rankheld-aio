<script setup lang="ts">
import { computed } from "vue";
import { formatTrendChange, metricChangeTone } from "~/utils/prototype-format";

const props = defineProps<{ change: number | null }>();

const tone = computed(() =>
  metricChangeTone(props.change ?? undefined, { lowerIsBetter: true }),
);
const label = computed(() => formatTrendChange(props.change));

const toneClass: Record<string, string> = {
  default: "text-muted-foreground",
  success: "text-up",
  danger: "text-down",
  warning: "text-amber-500",
};
</script>

<template>
  <span
    class="tnum text-xs font-medium"
    :class="toneClass[tone]"
  >{{ label }}</span>
</template>
