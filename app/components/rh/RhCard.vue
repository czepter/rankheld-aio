<script setup lang="ts">
defineProps<{
  title?: string;
  subtitle?: string;
}>();
</script>

<template>
  <!-- No border: layers differ by brightness. The light theme adds a hairline
       ring through the card shadow token. -->
  <div class="rounded-xl bg-card px-[22px] py-5 shadow-card">
    <div
      v-if="title || subtitle || $slots.actions"
      class="flex flex-wrap items-start gap-x-4 gap-y-2"
    >
      <div class="min-w-[11rem] max-w-full flex-1">
        <h3 v-if="title" class="text-[15px] font-medium text-fg">
          {{ title }}
        </h3>
        <p v-if="subtitle" class="mt-1.5 text-sm text-fg-2">
          {{ subtitle }}
        </p>
      </div>
      <div
        v-if="$slots.actions"
        class="flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-2"
      >
        <slot name="actions" />
      </div>
    </div>
    <slot />
  </div>
</template>
