<script setup lang="ts">
const model = defineModel<string>({ required: true });

/* The label is the placeholder as well as the accessible name. */
defineProps<{ label: string; disabled?: boolean }>();
</script>

<template>
  <label class="relative block w-full sm:w-64">
    <span class="sr-only">{{ label }}</span>
    <Icon
      name="lucide:search"
      class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3"
      aria-hidden="true"
    />
    <input
      v-model="model"
      type="search"
      :placeholder="label"
      :disabled="disabled"
      class="h-[34px] w-full rounded-md border border-line bg-field pr-3 pl-8 text-sm text-fg placeholder:text-fg-3 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-ring/50 disabled:opacity-50"
    />
  </label>
</template>
