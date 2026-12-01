<script setup lang="ts">
/* One dashed line and a numbered circle per note day, drawn inside a chart. */
defineProps<{
  marks: Array<{
    number: number;
    label: string;
    x: number;
    /** No number in the circle or the hover text. */
    unnumbered?: boolean;
  }>;
  top: number;
  bottom: number;
}>();
</script>

<template>
  <g v-for="mark in marks" :key="mark.number">
    <title v-if="mark.unnumbered">
      {{ $t("detail.notes.chartMarkUnnumbered", { label: mark.label }) }}
    </title>
    <title v-else>
      {{
        $t("detail.notes.chartMark", {
          number: mark.number,
          label: mark.label,
        })
      }}
    </title>
    <line
      :x1="mark.x"
      :x2="mark.x"
      :y1="top - 6"
      :y2="bottom"
      stroke="var(--chart-guide)"
      stroke-dasharray="3 4"
    />
    <circle
      :cx="mark.x"
      :cy="top - 10"
      r="7"
      fill="var(--card)"
      stroke="var(--chart-mark)"
    />
    <text
      v-if="!mark.unnumbered"
      :x="mark.x"
      :y="top - 6.5"
      text-anchor="middle"
      class="text-[9.5px] font-semibold"
      fill="var(--fg)"
    >
      {{ mark.number }}
    </text>
  </g>
</template>
