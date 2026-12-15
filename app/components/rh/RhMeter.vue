<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    /** 0 to 100; anything outside is clamped. */
    pct: number;
    color?: "blue" | "orange" | "grey";
  }>(),
  { color: "blue" },
);

const FILL = {
  blue: "bg-blue",
  orange: "bg-orange",
  grey: "bg-grey-series",
} as const;

const width = computed(() => Math.min(100, Math.max(0, props.pct)));
</script>

<template>
  <!-- The number is always printed next to it. -->
  <span
    class="block h-1.5 w-full overflow-hidden rounded-full bg-track"
    aria-hidden="true"
  >
    <!-- A small share stays visible; zero draws nothing at all. -->
    <span
      v-if="width > 0"
      class="block h-full min-w-1.5 rounded-full"
      :class="FILL[color]"
      :style="{ width: `${width}%` }"
    />
  </span>
</template>
