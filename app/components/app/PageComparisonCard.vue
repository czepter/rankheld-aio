<script setup lang="ts">
/* One section of the comparison: its heading and a card, with an optional bar
   of hint and controls above the rows. */
defineProps<{ id?: string; title: string; hint?: string }>();
</script>

<template>
  <section class="mt-10">
    <h2
      :id="id"
      class="mb-3.5 scroll-mt-[140px] text-[17px] font-medium text-fg"
    >
      {{ title }}
    </h2>
    <div class="rounded-xl bg-card px-[22px] py-1 shadow-card">
      <div
        v-if="hint || $slots.controls"
        class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line-soft py-3"
      >
        <p class="min-w-0 text-[13.5px] text-fg-2">{{ hint }}</p>
        <div v-if="$slots.controls" class="flex flex-wrap items-center gap-2">
          <slot name="controls" />
        </div>
      </div>
      <slot />
    </div>
  </section>
</template>
