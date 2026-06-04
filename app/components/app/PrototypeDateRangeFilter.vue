<script setup lang="ts">
import type {
  ProjectPerformanceFilterOption,
  ProjectPerformancePeriod,
} from "~/utils/project-performance-filters";
import {
  getProjectPerformancePeriodDateRange,
  getProjectPerformancePeriodFromDateRange,
} from "~/utils/project-performance-filters";

const props = defineProps<{
  label: string;
  modelValue: ProjectPerformancePeriod;
  options: readonly ProjectPerformanceFilterOption<ProjectPerformancePeriod>[];
}>();

const emit = defineEmits<{
  "update:modelValue": [value: ProjectPerformancePeriod];
}>();

const open = ref(false);
const draftRange = ref(getProjectPerformancePeriodDateRange(props.modelValue));

const selectedOption = computed(
  () =>
    props.options.find((option) => option.value === props.modelValue) ??
    props.options[0],
);

const draftPeriod = computed(() =>
  getProjectPerformancePeriodFromDateRange(draftRange.value),
);

watch(
  () => props.modelValue,
  (value) => {
    draftRange.value = getProjectPerformancePeriodDateRange(value);
  },
);

watch(open, (isOpen) => {
  if (isOpen) {
    draftRange.value = getProjectPerformancePeriodDateRange(props.modelValue);
  }
});

function applyPreset(value: ProjectPerformancePeriod) {
  draftRange.value = getProjectPerformancePeriodDateRange(value);
  emit("update:modelValue", value);
  open.value = false;
}

function applyDraftRange() {
  if (!draftPeriod.value) return;

  emit("update:modelValue", draftPeriod.value);
  open.value = false;
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border bg-secondary px-2.5 py-1.5 text-xs font-medium text-foreground whitespace-nowrap transition-colors hover:border-primary/50 focus:border-primary focus:outline-none"
        :aria-label="label"
      >
        <Icon
          name="lucide:calendar"
          class="size-3.5 text-muted-foreground"
          aria-hidden="true"
        />
        <span class="text-[11px] font-normal text-muted-foreground">
          {{ label }}:
        </span>
        <span>{{ selectedOption?.label }}</span>
        <Icon
          name="lucide:chevron-down"
          class="size-3 text-muted-foreground"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>

    <PopoverContent align="start" class="w-80 p-3">
      <div class="grid grid-cols-2 gap-2">
        <label class="space-y-1 text-xs text-muted-foreground">
          <span>Von</span>
          <Input
            type="date"
            :model-value="draftRange.start"
            class="h-8 text-xs"
            @update:model-value="draftRange.start = String($event)"
          />
        </label>
        <label class="space-y-1 text-xs text-muted-foreground">
          <span>Bis</span>
          <Input
            type="date"
            :model-value="draftRange.end"
            class="h-8 text-xs"
            @update:model-value="draftRange.end = String($event)"
          />
        </label>
      </div>

      <div class="mt-3 grid grid-cols-2 gap-2">
        <Button
          v-for="option in options"
          :key="option.value"
          type="button"
          size="sm"
          :variant="option.value === modelValue ? 'default' : 'outline'"
          class="h-8 justify-start text-xs"
          @click="applyPreset(option.value)"
        >
          {{ option.label }}
        </Button>
      </div>

      <div class="mt-3 flex justify-end">
        <Button
          type="button"
          size="sm"
          variant="outline"
          :disabled="!draftPeriod"
          @click="applyDraftRange"
        >
          Übernehmen
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>
