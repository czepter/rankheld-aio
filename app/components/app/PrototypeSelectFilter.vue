<script setup lang="ts">
import type { ProjectPerformanceFilterOption } from "~/utils/project-performance-filters";

defineProps<{
  label: string;
  modelValue: string;
  options: readonly ProjectPerformanceFilterOption[];
}>();

defineEmits<{
  "update:modelValue": [value: string];
}>();
</script>

<template>
  <Select
    :model-value="modelValue"
    @update:model-value="$emit('update:modelValue', String($event))"
  >
    <SelectTrigger
      :aria-label="label"
      class="h-8 w-full rounded-sm border-border bg-secondary/80 px-2.5 py-1.5 text-xs shadow-none hover:border-primary/50 focus:border-primary focus:ring-0 focus-visible:ring-0 sm:w-auto sm:min-w-[150px] [&_svg]:size-3.5"
    >
      <span class="text-muted-foreground">{{ label }}:</span>
      <SelectValue />
    </SelectTrigger>
    <SelectContent
      align="start"
      class="min-w-[var(--reka-select-trigger-width)] rounded-md border-border bg-card text-xs"
    >
      <SelectItem
        v-for="option in options"
        :key="option.value"
        :value="option.value"
        class="h-7 text-xs"
      >
        {{ option.label }}
      </SelectItem>
    </SelectContent>
  </Select>
</template>
