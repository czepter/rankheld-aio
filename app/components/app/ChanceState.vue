<script setup lang="ts">
/* Why a tab of Striking Distance has no list, with the way out if there is one. */
defineProps<{ title: string; text?: string }>();
</script>

<template>
  <div class="rounded-xl bg-card px-[22px] py-14 text-center shadow-card">
    <p class="text-[15px] font-medium text-fg">{{ title }}</p>
    <p v-if="text" class="mt-1.5 text-sm text-fg-2">{{ text }}</p>
    <div
      v-if="$slots.default"
      class="mt-4 flex flex-wrap items-center justify-center gap-4"
    >
      <slot />
    </div>
  </div>
</template>
