<script setup lang="ts">
import { sparklineGeometry } from "~/utils/rh-chart";

/* The course of a KPI, as decoration: its numbers are in the chart tables, so
   it is hidden from assistive technology and holds nothing to focus. */
const props = withDefaults(
  defineProps<{
    /** One entry per day of the axis; null is a day without a value. */
    values: Array<number | null>;
    /** Average position: 1 belongs on top. */
    inverted?: boolean;
    /** Smaller, for a compact strip. */
    compact?: boolean;
  }>(),
  { inverted: false, compact: false },
);

const BOX = { width: 100, height: 36 };

const geometry = computed(() =>
  sparklineGeometry(props.values, BOX, props.inverted),
);
</script>

<template>
  <!-- Stretched to the width of its cell; the strokes keep their thickness. -->
  <svg
    v-if="geometry"
    class="block w-full overflow-visible"
    :class="compact ? 'mt-2 h-6' : 'mt-3 h-9'"
    :viewBox="`0 0 ${BOX.width} ${BOX.height}`"
    preserveAspectRatio="none"
    aria-hidden="true"
    focusable="false"
  >
    <polygon
      v-for="area in geometry.areas"
      :key="area"
      :points="area"
      fill="var(--blue)"
      opacity="0.1"
    />
    <polyline
      v-for="line in geometry.lines"
      :key="line"
      :points="line"
      fill="none"
      stroke="var(--blue)"
      stroke-width="1.6"
      stroke-linejoin="round"
      stroke-linecap="round"
      vector-effect="non-scaling-stroke"
    />
    <!-- A zero-length stroke with round caps stays a round dot when the box
         is stretched, which a circle would not. -->
    <path
      v-for="dot in geometry.dots"
      :key="dot.x"
      :d="`M${dot.x} ${dot.y}h0`"
      stroke="var(--blue)"
      stroke-width="4"
      stroke-linecap="round"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>
