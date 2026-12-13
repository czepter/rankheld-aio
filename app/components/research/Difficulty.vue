<script setup lang="ts">
defineProps<{ value: number | null | undefined }>();
</script>

<template>
  <span v-if="typeof value === 'number'" class="flex items-center gap-2">
    <span class="w-11 shrink-0"><RhMeter :pct="value" /></span>
    <span class="tabular-nums">{{ value }}</span>
  </span>
</template>
