<script setup lang="ts">
/*
 * A select that runs a command: choosing an entry emits it, and the select
 * goes back to its label, since there is no current value to keep showing.
 */
const props = defineProps<{
  label: string;
  options: readonly { value: string; label: string }[];
  disabled?: boolean;
}>();
const emit = defineEmits<{ pick: [value: string] }>();
</script>

<template>
  <Select
    model-value=""
    :disabled="disabled"
    @update:model-value="!props.disabled && emit('pick', String($event))"
  >
    <SelectTrigger
      :aria-label="label"
      :disabled="disabled"
      class="h-8 min-w-0 rounded-sm border-border bg-secondary px-2 text-xs shadow-none focus-visible:ring-0 dark:bg-secondary dark:hover:bg-secondary"
    >
      <SelectValue :placeholder="label" />
    </SelectTrigger>
    <SelectContent align="start" class="max-w-80">
      <SelectItem
        v-for="o in options"
        :key="o.value"
        :value="o.value"
        class="text-xs"
      >
        {{ o.label }}
      </SelectItem>
    </SelectContent>
  </Select>
</template>
