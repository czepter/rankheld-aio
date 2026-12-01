<script setup lang="ts">
/* A segmented control with text segments: one pressed button at a time. */
const model = defineModel<string>({ required: true });

defineProps<{
  options: ReadonlyArray<{
    key: string;
    label: string;
    disabled?: boolean;
    /** Id of the text that says why a segment is off. */
    describedBy?: string;
  }>;
  /** Names the group for assistive technology. */
  label: string;
}>();
</script>

<template>
  <div
    class="inline-flex max-w-full flex-wrap gap-0.5 rounded-md bg-raised p-0.5"
    role="group"
    :aria-label="label"
  >
    <button
      v-for="option in options"
      :key="option.key"
      type="button"
      class="h-7 cursor-pointer rounded-[6px] px-[9px] text-[13px] whitespace-nowrap transition-colors disabled:cursor-default disabled:opacity-50"
      :class="
        model === option.key
          ? 'bg-seg-on text-fg shadow-seg'
          : 'text-fg-2 enabled:hover:text-fg'
      "
      :disabled="option.disabled"
      :aria-describedby="option.describedBy"
      :aria-pressed="model === option.key"
      @click="model = option.key"
    >
      {{ option.label }}
    </button>
  </div>
</template>
