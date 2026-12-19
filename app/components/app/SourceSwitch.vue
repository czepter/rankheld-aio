<script setup lang="ts">
/* Google | Bing | Beide in the filter bar. Not shown without a Bing site. */
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

const source = defineModel<SearchPerformanceSource>({ required: true });

withDefaults(
  defineProps<{
    /** A Bing site is bound to the project. */
    available?: boolean;
  }>(),
  { available: true },
);
</script>

<template>
  <RhSegmented
    v-if="available"
    :model-value="source"
    :label="$t('searchPerformance.source.label')"
    :options="[
      { value: 'google', label: $t('searchPerformance.source.google') },
      { value: 'bing', label: $t('searchPerformance.source.bing') },
      { value: 'all', label: $t('searchPerformance.source.all') },
    ]"
    @update:model-value="source = $event as SearchPerformanceSource"
  />
</template>
