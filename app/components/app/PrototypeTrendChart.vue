<script setup lang="ts">
const values = [31, 36, 34, 43, 40, 47, 53, 49, 57, 62, 59, 68];
const width = 360;
const height = 120;
const padding = 12;
const minValue = Math.min(...values);
const maxValue = Math.max(...values);
const range = maxValue - minValue || 1;
const step = (width - padding * 2) / (values.length - 1);

const points = values
  .map((value, index) => {
    const x = padding + index * step;
    const y =
      height - padding - ((value - minValue) / range) * (height - padding * 2);

    return `${x.toFixed(1)},${y.toFixed(1)}`;
  })
  .join(" ");
</script>

<template>
  <div class="border border-border bg-card px-3 py-2">
    <svg
      class="h-[120px] w-full"
      :viewBox="`0 0 ${width} ${height}`"
      role="img"
      aria-label="Trend chart"
    >
      <line
        v-for="y in [24, 48, 72, 96]"
        :key="y"
        :x1="padding"
        :x2="width - padding"
        :y1="y"
        :y2="y"
        stroke="currentColor"
        class="text-border"
        stroke-width="1"
      />
      <polyline
        :points="points"
        fill="none"
        stroke="#faff69"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2.5"
      />
    </svg>
  </div>
</template>
