<script setup lang="ts">
import type { ColumnModel } from "~~/shared/utils/page-comparison-columns";

defineProps<{ columns: ColumnModel[]; running?: boolean }>();
</script>

<template>
  <!-- Pinned to the top of the scrolling panel on wide screens; a stacked list on a phone. -->
  <div
    class="z-10 mt-6 rounded-xl bg-card px-[22px] pt-4 pb-3.5 shadow-card md:sticky md:top-0"
    :class="
      columns.length === 3
        ? 'md:grid md:grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))] md:gap-x-6'
        : 'md:grid md:grid-cols-[minmax(0,1.1fr)_repeat(2,minmax(0,1fr))] md:gap-x-6'
    "
  >
    <div class="hidden md:block" aria-hidden="true" />
    <AppPageComparisonColumnHead
      v-for="column in columns"
      :key="column.slot"
      :column="column"
      :running="running"
      class="max-md:mb-3 max-md:last:mb-0"
    />
  </div>
</template>
