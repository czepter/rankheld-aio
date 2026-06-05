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
const comparisonMode = ref<"previous" | "year">("previous");

const selectedOption = computed(
  () =>
    props.options.find((option) => option.value === props.modelValue) ??
    props.options[0],
);

const selectedRange = computed(() =>
  getProjectPerformancePeriodDateRange(props.modelValue),
);

const draftPeriod = computed(() =>
  getProjectPerformancePeriodFromDateRange(draftRange.value),
);

const comparisonLabel = computed(() =>
  comparisonMode.value === "previous"
    ? "vorheriger Periode"
    : "Periode vor einem Jahr",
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

function formatDisplayDate(value: string) {
  const [year, month, day] = value.split("-");

  if (!year || !month || !day) {
    return value;
  }

  return `${day}.${month}.${year}`;
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-8 w-full items-center justify-between gap-2 rounded-sm border border-primary bg-secondary/80 px-2.5 py-1.5 text-xs font-medium text-foreground whitespace-nowrap transition-colors hover:border-primary focus:outline-none sm:w-auto sm:min-w-[230px]"
        :aria-label="label"
      >
        <span class="flex min-w-0 items-center gap-1.5">
          <Icon
            name="lucide:calendar"
            class="size-3.5 shrink-0 text-foreground"
            aria-hidden="true"
          />
          <span class="text-muted-foreground">{{ label }}:</span>
          <span class="truncate">{{ selectedOption?.label }}</span>
        </span>
        <Icon
          :name="open ? 'lucide:chevron-up' : 'lucide:chevron-down'"
          class="size-3.5 shrink-0 text-foreground"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>

    <PopoverContent
      align="end"
      :side-offset="10"
      class="w-[min(calc(100vw-2rem),720px)] overflow-hidden rounded-md border-border bg-card p-0 text-xs shadow-2xl"
    >
      <div class="grid gap-3 p-3 md:grid-cols-[minmax(180px,260px)_1fr]">
        <section>
          <h2
            class="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground"
          >
            Schnellwahl
          </h2>
          <div class="space-y-1">
            <button
              v-for="option in options"
              :key="option.value"
              type="button"
              class="flex h-8 w-full items-center justify-between rounded-sm border px-2.5 text-left text-xs transition-colors"
              :class="
                option.value === modelValue
                  ? 'border-primary/60 bg-primary/10 text-foreground'
                  : 'border-transparent text-muted-foreground hover:border-border hover:bg-secondary/70 hover:text-foreground'
              "
              @click="applyPreset(option.value)"
            >
              <span>{{ option.label }}</span>
              <Icon
                v-if="option.value === modelValue"
                name="lucide:check"
                class="size-3.5 text-primary"
                aria-hidden="true"
              />
            </button>
          </div>
        </section>

        <section class="rounded-sm border border-border bg-background/30 p-3">
          <h2
            class="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground"
          >
            Benutzerdefiniert
          </h2>
          <div class="grid gap-2">
            <label class="space-y-1 text-xs text-muted-foreground">
              <span>Von</span>
              <Input
                type="date"
                :model-value="draftRange.start"
                class="h-8 rounded-sm border-border bg-background px-2.5 font-mono text-xs font-semibold text-foreground"
                @update:model-value="draftRange.start = String($event)"
              />
            </label>
            <label class="space-y-1 text-xs text-muted-foreground">
              <span>Bis</span>
              <Input
                type="date"
                :model-value="draftRange.end"
                class="h-8 rounded-sm border-border bg-background px-2.5 font-mono text-xs font-semibold text-foreground"
                @update:model-value="draftRange.end = String($event)"
              />
            </label>
          </div>

          <div class="my-3 border-t border-border" />

          <h2
            class="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground"
          >
            Vergleichen mit
          </h2>
          <div class="space-y-1" role="radiogroup" aria-label="Vergleichen mit">
            <button
              type="button"
              class="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-xs transition-colors"
              :class="
                comparisonMode === 'previous'
                  ? 'bg-primary/10 text-foreground'
                  : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground'
              "
              role="radio"
              :aria-checked="comparisonMode === 'previous'"
              @click="comparisonMode = 'previous'"
            >
              <span
                class="flex size-4 shrink-0 items-center justify-center rounded-full border"
                :class="
                  comparisonMode === 'previous'
                    ? 'border-primary'
                    : 'border-border'
                "
              >
                <span
                  v-if="comparisonMode === 'previous'"
                  class="size-1.5 rounded-full bg-primary"
                />
              </span>
              <span>Vorherige Periode</span>
            </button>

            <button
              type="button"
              class="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-xs transition-colors"
              :class="
                comparisonMode === 'year'
                  ? 'bg-primary/10 text-foreground'
                  : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground'
              "
              role="radio"
              :aria-checked="comparisonMode === 'year'"
              @click="comparisonMode = 'year'"
            >
              <span
                class="flex size-4 shrink-0 items-center justify-center rounded-full border"
                :class="
                  comparisonMode === 'year' ? 'border-primary' : 'border-border'
                "
              >
                <span
                  v-if="comparisonMode === 'year'"
                  class="size-1.5 rounded-full bg-primary"
                />
              </span>
              <span>Periode vor einem Jahr</span>
            </button>
          </div>

          <div class="mt-3 flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              class="h-8 text-xs"
              :disabled="!draftPeriod"
              @click="applyDraftRange"
            >
              Übernehmen
            </Button>
          </div>
        </section>
      </div>

      <div
        class="border-t border-border px-3 py-2.5 text-xs text-muted-foreground"
      >
        Aktiv: {{ formatDisplayDate(selectedRange.start) }} bis
        {{ formatDisplayDate(selectedRange.end) }} · Vergleich mit
        {{ comparisonLabel }}
      </div>
    </PopoverContent>
  </Popover>
</template>
