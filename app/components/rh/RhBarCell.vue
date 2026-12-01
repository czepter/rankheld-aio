<script setup lang="ts">
/* A number with its share of the largest one. The bar only repeats the number,
   so assistive technology skips it. */
defineProps<{ value: string; percent: number }>();
</script>

<template>
  <span class="flex items-center justify-end gap-2.5">
    <span
      class="hidden h-1.5 w-[72px] shrink-0 overflow-hidden rounded-full bg-track sm:block"
      aria-hidden="true"
    >
      <span
        class="block h-full rounded-full bg-blue"
        :style="{ width: `${percent}%` }"
      />
    </span>
    <span class="min-w-[3.5em] text-right">{{ value }}</span>
  </span>
</template>
