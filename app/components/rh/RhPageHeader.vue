<script setup lang="ts">
defineProps<{
  title: string;
  /** One sentence saying what the page answers. */
  description?: string;
}>();
</script>

<template>
  <header class="flex flex-wrap items-start justify-between gap-6">
    <div class="min-w-0">
      <h1
        class="mb-2 font-serif text-[31px] leading-[1.15] font-normal tracking-[-0.015em] text-fg"
      >
        {{ title }}
      </h1>
      <p v-if="description" class="max-w-[720px] text-[15px] text-fg-2">
        {{ description }}
      </p>
    </div>
    <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2">
      <slot name="actions" />
    </div>
  </header>
</template>
