<script setup lang="ts">
/* A whole state of a page: nothing searched yet, no data, not set up. */
defineProps<{ icon?: string; title?: string; text: string }>();
</script>

<template>
  <div
    class="flex flex-col items-center rounded-xl bg-card px-6 py-12 text-center shadow-card"
    data-state-panel
  >
    <Icon
      v-if="icon"
      :name="icon"
      class="mb-3 size-5 text-fg-3"
      aria-hidden="true"
    />
    <h2 v-if="title" class="mb-2 font-serif text-[21px] text-fg">
      {{ title }}
    </h2>
    <p class="max-w-[440px] text-[14.5px] text-fg-2">{{ text }}</p>
    <div v-if="$slots.default" class="mt-4">
      <slot />
    </div>
  </div>
</template>
