<script setup lang="ts">
import type {
  ProjectPerformanceCompareMode,
  ProjectPerformanceDateRange,
  ProjectPerformanceFilterOption,
  ProjectPerformanceFilters,
  ProjectPerformancePeriod,
} from "~/utils/project-performance-filters";
import {
  getProjectPerformancePeriodDateRange,
  getProjectPerformancePeriodFromDateRange,
} from "~/utils/project-performance-filters";

const props = defineProps<{
  compare: ProjectPerformanceCompareMode;
  dateRange: ProjectPerformanceDateRange;
  label: string;
  options: readonly ProjectPerformanceFilterOption<ProjectPerformancePeriod>[];
  /** For a page that compares nothing: the choice would do nothing. */
  hideCompare?: boolean;
}>();

const emit = defineEmits<{
  "update:filters": [value: Partial<ProjectPerformanceFilters>];
}>();

const { t, locale } = useI18n();

/* The options carry German labels; here they are named by their value. */
const periodLabel = (value: ProjectPerformancePeriod) =>
  t(`detail.filters.period.${value}`);

const open = ref(false);
const draftRange = ref({ ...props.dateRange });
const customMode = ref(false);

const activePeriod = computed(() =>
  getProjectPerformancePeriodFromDateRange(props.dateRange),
);

const selectedOption = computed(() =>
  activePeriod.value
    ? props.options.find((option) => option.value === activePeriod.value)
    : null,
);

const selectedRangeLabel = computed(() =>
  selectedOption.value
    ? periodLabel(selectedOption.value.value)
    : t("detail.dateRange.custom"),
);

const comparisonLabel = computed(() =>
  t(
    props.compare === "previous"
      ? "detail.dateRange.previousPeriodObject"
      : "detail.dateRange.yearAgo",
  ),
);

const draftRangeIsValid = computed(
  () =>
    isIsoDate(draftRange.value.start) &&
    isIsoDate(draftRange.value.end) &&
    draftRange.value.start <= draftRange.value.end,
);

watch(
  () => props.dateRange,
  (value) => {
    draftRange.value = { ...value };
  },
  { deep: true },
);

watch(open, (isOpen) => {
  if (isOpen) {
    draftRange.value = { ...props.dateRange };
    customMode.value = activePeriod.value === null;
  }
});

function applyPreset(value: ProjectPerformancePeriod) {
  customMode.value = false;
  const range = getProjectPerformancePeriodDateRange(value);
  draftRange.value = range;
  emit("update:filters", {
    startDate: range.start,
    endDate: range.end,
  });
  open.value = false;
}

function selectCustomRange() {
  customMode.value = true;
  draftRange.value = { ...props.dateRange };
}

function applyDraftRange() {
  if (!draftRangeIsValid.value) return;

  emit("update:filters", {
    startDate: draftRange.value.start,
    endDate: draftRange.value.end,
  });
  open.value = false;
}

function updateComparison(value: ProjectPerformanceCompareMode) {
  emit("update:filters", { compare: value });
}

function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function formatDisplayDate(value: string) {
  const [year, month, day] = value.split("-");

  if (!year || !month || !day) {
    return value;
  }

  return [day, month, year].join(locale.value === "de" ? "." : "/");
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-8 w-full items-center justify-between gap-2 rounded-sm border border-border bg-secondary/80 px-2.5 py-1.5 text-xs font-medium text-foreground whitespace-nowrap transition-colors hover:border-primary/50 focus:border-primary focus:outline-none sm:w-auto sm:min-w-[230px]"
        :aria-label="label"
      >
        <span class="flex min-w-0 items-center gap-1.5">
          <Icon
            name="lucide:calendar"
            class="size-3.5 shrink-0 text-foreground"
            aria-hidden="true"
          />
          <span class="text-muted-foreground">{{ label }}:</span>
          <span class="truncate">{{ selectedRangeLabel }}</span>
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
      :class="[
        'overflow-hidden rounded-md border-border bg-card p-0 text-xs shadow-2xl',
        customMode
          ? 'w-[min(calc(100vw-2rem),720px)]'
          : 'w-[min(calc(100vw-2rem),560px)]',
      ]"
    >
      <div class="grid gap-3 p-3 md:grid-cols-[minmax(180px,260px)_1fr]">
        <section>
          <h2 class="mb-2 text-xs font-semibold text-muted-foreground">
            {{ $t("detail.dateRange.quick") }}
          </h2>
          <div class="space-y-1">
            <button
              v-for="option in options"
              :key="option.value"
              type="button"
              class="flex h-8 w-full items-center justify-between rounded-sm border px-2.5 text-left text-xs transition-colors"
              :class="
                !customMode && option.value === activePeriod
                  ? 'border-primary/60 bg-primary/10 text-foreground'
                  : 'border-transparent text-muted-foreground hover:border-border hover:bg-secondary/70 hover:text-foreground'
              "
              @click="applyPreset(option.value)"
            >
              <span>{{ periodLabel(option.value) }}</span>
              <Icon
                v-if="!customMode && option.value === activePeriod"
                name="lucide:check"
                class="size-3.5 text-primary"
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              class="flex h-8 w-full items-center justify-between rounded-sm border px-2.5 text-left text-xs transition-colors"
              :class="
                customMode
                  ? 'border-primary/60 bg-primary/10 text-foreground'
                  : 'border-transparent text-muted-foreground hover:border-border hover:bg-secondary/70 hover:text-foreground'
              "
              @click="selectCustomRange"
            >
              <span>{{ $t("detail.dateRange.custom") }}</span>
              <Icon
                v-if="customMode"
                name="lucide:check"
                class="size-3.5 text-primary"
                aria-hidden="true"
              />
            </button>
          </div>
        </section>

        <div class="space-y-3">
          <section
            v-if="customMode"
            class="rounded-sm border border-border bg-background/30 p-3"
          >
            <h2 class="mb-2 text-xs font-semibold text-muted-foreground">
              {{ $t("detail.dateRange.custom") }}
            </h2>
            <div class="grid gap-2">
              <label class="space-y-1 text-xs text-muted-foreground">
                <span>{{ $t("detail.dateRange.from") }}</span>
                <Input
                  type="date"
                  :model-value="draftRange.start"
                  class="h-8 rounded-sm border-border bg-background px-2.5 tabular-nums !text-xs font-semibold text-foreground"
                  @update:model-value="draftRange.start = String($event)"
                />
              </label>
              <label class="space-y-1 text-xs text-muted-foreground">
                <span>{{ $t("detail.dateRange.to") }}</span>
                <Input
                  type="date"
                  :model-value="draftRange.end"
                  class="h-8 rounded-sm border-border bg-background px-2.5 tabular-nums !text-xs font-semibold text-foreground"
                  @update:model-value="draftRange.end = String($event)"
                />
              </label>
            </div>

            <div class="mt-3 flex justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                class="h-8 text-xs"
                :disabled="!draftRangeIsValid"
                @click="applyDraftRange"
              >
                {{ $t("detail.dateRange.apply") }}
              </Button>
            </div>
          </section>

          <section
            v-if="!hideCompare"
            class="rounded-sm border border-border bg-background/30 p-3"
          >
            <h2 class="mb-2 text-xs font-semibold text-muted-foreground">
              {{ $t("detail.dateRange.compareWith") }}
            </h2>
            <div
              class="space-y-1"
              role="radiogroup"
              :aria-label="$t('detail.dateRange.compareWith')"
            >
              <button
                type="button"
                class="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-xs transition-colors"
                :class="
                  compare === 'previous'
                    ? 'bg-primary/10 text-foreground'
                    : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground'
                "
                role="radio"
                :aria-checked="compare === 'previous'"
                @click="updateComparison('previous')"
              >
                <span
                  class="flex size-4 shrink-0 items-center justify-center rounded-full border"
                  :class="
                    compare === 'previous' ? 'border-primary' : 'border-border'
                  "
                >
                  <span
                    v-if="compare === 'previous'"
                    class="size-1.5 rounded-full bg-primary"
                  />
                </span>
                <span>{{ $t("detail.dateRange.previousPeriod") }}</span>
              </button>

              <button
                type="button"
                class="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-xs transition-colors"
                :class="
                  compare === 'year'
                    ? 'bg-primary/10 text-foreground'
                    : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground'
                "
                role="radio"
                :aria-checked="compare === 'year'"
                @click="updateComparison('year')"
              >
                <span
                  class="flex size-4 shrink-0 items-center justify-center rounded-full border"
                  :class="
                    compare === 'year' ? 'border-primary' : 'border-border'
                  "
                >
                  <span
                    v-if="compare === 'year'"
                    class="size-1.5 rounded-full bg-primary"
                  />
                </span>
                <span>{{ $t("detail.dateRange.yearAgo") }}</span>
              </button>
            </div>
          </section>
        </div>
      </div>

      <div
        class="border-t border-border px-3 py-2.5 text-xs text-muted-foreground"
      >
        {{
          $t(
            hideCompare
              ? "detail.dateRange.activeNoCompare"
              : "detail.dateRange.active",
            {
              start: formatDisplayDate(dateRange.start),
              end: formatDisplayDate(dateRange.end),
              comparison: comparisonLabel,
            },
          )
        }}
      </div>
    </PopoverContent>
  </Popover>
</template>
