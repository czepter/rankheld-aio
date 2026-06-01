<script setup lang="ts">
const props = defineProps<{
  good: number;
  needsImprovement: number;
  poor: number;
}>();

const total = computed(() => props.good + props.needsImprovement + props.poor);

const segmentWidth = (value: number) =>
  total.value > 0 ? `${(value / total.value) * 100}%` : "0%";
</script>

<template>
  <div class="flex h-2 w-full overflow-hidden rounded-sm bg-secondary">
    <div
      class="h-full"
      :style="{ width: segmentWidth(good), backgroundColor: '#4ade80' }"
    />
    <div
      class="h-full"
      :style="{
        width: segmentWidth(needsImprovement),
        backgroundColor: '#fbbf24',
      }"
    />
    <div
      class="h-full"
      :style="{ width: segmentWidth(poor), backgroundColor: '#f87171' }"
    />
  </div>
</template>
