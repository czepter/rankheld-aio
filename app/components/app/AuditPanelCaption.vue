<script setup lang="ts">
/* The line over a list or a chart of the overview card: what it shows on the
   left, a legend or a link on the right. */
export type CaptionLegend = {
  key: string;
  label: string;
  /** A class that fills the swatch. */
  fill?: string;
  /** A colour that fills the swatch. */
  color?: string;
};

defineProps<{ title: string; legend?: CaptionLegend[] }>();
</script>

<template>
  <div
    class="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 text-[13px] text-fg-2"
  >
    <span>{{ title }}</span>
    <span class="flex flex-wrap items-center gap-x-3.5 gap-y-0.5">
      <span
        v-for="item in legend"
        :key="item.key"
        class="flex items-center gap-1.5"
      >
        <span
          class="size-2.5 rounded-[3px]"
          :class="item.fill"
          :style="item.color ? { background: item.color } : undefined"
          aria-hidden="true"
        />
        {{ item.label }}
      </span>
      <slot />
    </span>
  </div>
</template>
