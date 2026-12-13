<script setup lang="ts">
/*
 * A labelled filter in a filter bar: the label, then the current choice, which
 * opens a list. An empty value means "all", shown as `allLabel`.
 */
const props = defineProps<{
  label: string;
  options: readonly { value: string; label: string }[];
  /** Text of the entry that clears the filter; without it there is none. */
  allLabel?: string;
  disabled?: boolean;
  /** Why the filter is disabled, as a hover text. */
  hint?: string;
}>();

const model = defineModel<string>({ default: "" });

// Select items may not have an empty value.
const ALL = "__all__";
const shown = computed(() => model.value || (props.allLabel ? ALL : ""));
const pick = (value: unknown) => {
  model.value = value === ALL ? "" : String(value);
};
</script>

<template>
  <Select :model-value="shown" :disabled="disabled" @update:model-value="pick">
    <SelectTrigger
      :aria-label="hint ? `${label}. ${hint}` : label"
      :title="hint"
      class="h-[34px] max-w-full min-w-0 gap-2 rounded-md border-0 bg-raised px-3 text-[13.5px] text-fg shadow-none focus-visible:ring-0 dark:bg-raised dark:hover:bg-raised"
    >
      <span class="text-fg-3">{{ label }}</span>
      <SelectValue />
    </SelectTrigger>
    <SelectContent align="start">
      <SelectItem v-if="allLabel" :value="ALL">{{ allLabel }}</SelectItem>
      <SelectItem v-for="o in options" :key="o.value" :value="o.value">
        {{ o.label }}
      </SelectItem>
    </SelectContent>
  </Select>
</template>
