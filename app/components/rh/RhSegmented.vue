<script lang="ts">
export type RhSegment = {
  value: string;
  label: string;
  count?: string;
  disabled?: boolean;
  /** Why it is disabled, as a hover text. */
  title?: string;
};
</script>

<script setup lang="ts">
/* A few exclusive choices in one raised track, the active one lifted. */
const model = defineModel<string>({ required: true });

defineProps<{ options: RhSegment[]; label: string }>();

const segmentClass = (active: boolean) => [
  "inline-flex h-7 min-w-0 cursor-pointer disabled:cursor-default disabled:opacity-50 items-center justify-center gap-1.5 rounded-[6px] px-3 text-[13.5px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-ring",
  active ? "bg-seg-on text-fg shadow-seg" : "text-fg-2 hover:text-fg",
];
</script>

<template>
  <div
    class="inline-flex gap-0.5 rounded-md bg-raised p-0.5"
    role="group"
    :aria-label="label"
  >
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      :class="segmentClass(model === option.value)"
      :aria-pressed="model === option.value"
      :disabled="option.disabled"
      :title="option.title"
      @click="model = option.value"
    >
      {{ option.label }}
      <span v-if="option.count !== undefined" class="text-fg-3 tabular-nums">{{
        option.count
      }}</span>
    </button>
  </div>
</template>
