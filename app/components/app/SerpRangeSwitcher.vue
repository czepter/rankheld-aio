<script setup lang="ts">
import { SERP_RANGE_OPTIONS, type SerpRange } from "~/utils/serp-performance-filters";

defineProps<{ modelValue: SerpRange }>();
const emit = defineEmits<{ "update:modelValue": [SerpRange] }>();

const { t } = useI18n();

const rangeLabel = computed<Record<SerpRange, string>>(() => ({
  "7d": t("serp.detail.rangeSeven"),
  "90d": t("serp.detail.rangeNinety"),
  "1y": t("serp.detail.rangeYear"),
}));
</script>

<template>
  <div
    class="inline-flex overflow-hidden rounded-sm border border-border"
    role="group"
  >
    <button
      v-for="range in SERP_RANGE_OPTIONS"
      :key="range"
      type="button"
      class="h-8 px-3 text-xs font-medium transition-colors"
      :class="
        modelValue === range
          ? 'bg-primary text-primary-foreground'
          : 'bg-secondary text-muted-foreground hover:text-foreground'
      "
      :aria-pressed="modelValue === range"
      @click="emit('update:modelValue', range)"
    >
      {{ rangeLabel[range] }}
    </button>
  </div>
</template>
