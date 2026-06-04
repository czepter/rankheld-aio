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
      class="h-8 rounded-sm border-border bg-secondary px-2.5 py-1.5 text-xs shadow-none hover:border-primary/50 focus:border-primary focus:ring-0 focus-visible:ring-0 [&_svg]:size-3"
    >
      <span class="text-muted-foreground">{{ label }}:</span>
      <SelectValue />
    </SelectTrigger>
    <SelectContent
      align="start"
      class="min-w-[var(--reka-select-trigger-width)]"
    >
      <SelectItem
        v-for="option in options"
        :key="option.value"
        :value="option.value"
        class="text-xs"
      >
        {{ option.label }}
      </SelectItem>
    </SelectContent>
  </Select>
</template>
