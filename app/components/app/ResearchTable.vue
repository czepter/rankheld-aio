<script setup lang="ts">
/*
 * The ideas of one search term: filter row, selection bar, table and pager.
 * Filtering and sorting run in the page, at no cost.
 */
import { computed, ref, watch } from "vue";

import {
  CPC_RANGES,
  DIFFICULTY_RANGES,
  SORT_CHOICES,
  VOLUME_RANGES,
  formatFigure,
  localVolumeProblem,
  noFilters,
  paginate,
  parseRange,
  viewRows,
  type ResultFilters,
  type SortChoice,
} from "~/utils/research-keywords";
import { formatCpc } from "~/utils/research-ui";
import type { KeywordResearchRow } from "~~/shared/types/keyword-research";
import { SEARCH_INTENTS } from "~~/shared/utils/search-intent";

const filters = defineModel<ResultFilters>("filters", { required: true });
const sort = defineModel<SortChoice>("sort", { required: true });
/** Normalised keywords, over all pages. */
const selected = defineModel<string[]>("selected", { required: true });

const props = defineProps<{
  rows: KeywordResearchRow[];
  /** Where volume, CPC and competition come from: "Jena". Empty for a country. */
  localPlace?: string;
  /** Where difficulty and intent come from in a city search: "Deutschland". */
  nationalPlace?: string;
  /** The market has no difficulty and intent. */
  basic?: boolean;
}>();
defineEmits<{ serp: [keyword: string] }>();

const { t, locale } = useI18n();

const page = ref(1);
const pageSize = ref(25);
const expanded = ref<string[]>([]);
const filtersOpen = ref(false);

const visible = computed(() => viewRows(props.rows, filters.value, sort.value));
const slice = computed(() =>
  paginate(visible.value, page.value, pageSize.value),
);
watch([filters, sort, pageSize, () => props.rows.length], () => {
  page.value = 1;
});
const maxVolume = computed(() =>
  Math.max(1, ...visible.value.map((row) => row.volume ?? 0)),
);

const isSelected = (row: KeywordResearchRow) =>
  selected.value.includes(row.normalizedKeyword);
function toggle(row: KeywordResearchRow) {
  selected.value = isSelected(row)
    ? selected.value.filter((key) => key !== row.normalizedKeyword)
    : [...selected.value, row.normalizedKeyword];
}
const allSelected = computed(
  () => visible.value.length > 0 && visible.value.every(isSelected),
);
function toggleAll() {
  const keys = visible.value.map((row) => row.normalizedKeyword);
  selected.value = allSelected.value
    ? selected.value.filter((key) => !keys.includes(key))
    : [...new Set([...selected.value, ...keys])];
}

const toggleVariants = (key: string) => {
  expanded.value = expanded.value.includes(key)
    ? expanded.value.filter((entry) => entry !== key)
    : [...expanded.value, key];
};

type Line = { row: KeywordResearchRow; sub: boolean };
const lines = computed<Line[]>(() =>
  slice.value.rows.flatMap((row) => [
    { row, sub: false },
    ...(expanded.value.includes(row.normalizedKeyword)
      ? (row.variants ?? []).map((variant) => ({ row: variant, sub: true }))
      : []),
  ]),
);

const setFilter = (key: keyof ResultFilters, value: string) => {
  filters.value = { ...filters.value, [key]: value };
};

const rangeLabel = (value: string, unit: (amount: number) => string) => {
  const { min, max } = parseRange(value);
  if (min !== undefined && max !== undefined) {
    return t("research.keywords.filters.between", {
      min: unit(min),
      max: unit(max),
    });
  }
  return min !== undefined
    ? t("research.keywords.filters.from", { value: unit(min) })
    : t("research.keywords.filters.upTo", { value: unit(max!) });
};
const figure = (amount: number) => formatFigure(amount, locale.value);
const rangeFilters = computed(() => [
  {
    key: "volume" as const,
    label: t("research.keywords.columns.volume"),
    options: VOLUME_RANGES.map((value) => ({
      value,
      label: rangeLabel(value, figure),
    })),
  },
  {
    key: "cpc" as const,
    label: t("research.keywords.columns.cpc"),
    options: CPC_RANGES.map((value) => ({
      value,
      label: rangeLabel(value, (amount) => formatCpc(amount, locale.value)),
    })),
  },
  ...(props.basic
    ? []
    : [
        {
          key: "difficulty" as const,
          label: t("research.keywords.columns.difficulty"),
          options: DIFFICULTY_RANGES.map((value) => ({
            value,
            label: rangeLabel(value, figure),
          })),
        },
        {
          key: "intent" as const,
          label: t("research.keywords.columns.intent"),
          options: SEARCH_INTENTS.map((value) => ({
            value,
            label: t(`intent.${value}`),
          })),
        },
      ]),
]);
const sortOptions = computed(() =>
  SORT_CHOICES.filter(
    (choice) => !props.basic || !choice.startsWith("difficulty"),
  ).map((value) => {
    const [key, direction] = value.split(":");
    return {
      value,
      label: `${t(`research.keywords.columns.${key}`)} ${direction === "asc" ? "↑" : "↓"}`,
    };
  }),
);

const problemText = (row: KeywordResearchRow) => {
  const problem = props.localPlace ? localVolumeProblem(row) : null;
  if (!problem) return null;
  return problem.kind === "character"
    ? t("research.keywords.noLocalVolume.character", { char: problem.char })
    : t("research.keywords.noLocalVolume.length");
};

const columns = computed(() => [
  { key: "volume", sub: props.localPlace },
  { key: "cpc", sub: props.localPlace },
  { key: "competition", sub: props.localPlace },
  ...(props.basic
    ? []
    : [
        { key: "difficulty", sub: props.nationalPlace },
        { key: "intent", sub: props.nationalPlace },
      ]),
]);

const FIELD =
  "h-[34px] min-w-0 rounded-md border border-line bg-field px-3 text-sm text-fg placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring/50";
const NUMBER = "px-3 py-2.5 text-right tabular-nums whitespace-nowrap";
</script>

<template>
  <section class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <input
        type="search"
        :value="filters.include"
        :class="[FIELD, 'max-sm:flex-1 sm:w-56']"
        :placeholder="$t('research.keywords.filters.include')"
        :aria-label="$t('research.keywords.filters.includeLabel')"
        @input="setFilter('include', ($event.target as HTMLInputElement).value)"
      />
      <button
        type="button"
        class="h-[34px] cursor-pointer rounded-md bg-raised px-3 text-[13.5px] text-fg sm:hidden"
        :aria-expanded="filtersOpen"
        @click="filtersOpen = !filtersOpen"
      >
        {{ $t("research.keywords.filters.button") }}
      </button>
      <div
        class="contents"
        :class="filtersOpen ? '' : 'max-sm:hidden'"
        data-more-filters
      >
        <input
          type="search"
          :value="filters.exclude"
          :class="[FIELD, 'max-sm:w-full sm:w-44']"
          :placeholder="$t('research.keywords.filters.exclude')"
          :aria-label="$t('research.keywords.filters.exclude')"
          @input="
            setFilter('exclude', ($event.target as HTMLInputElement).value)
          "
        />
        <AppFilterSelect
          v-for="filter in rangeFilters"
          :key="filter.key"
          :model-value="filters[filter.key]"
          :label="filter.label"
          :all-label="$t('research.keywords.filters.all')"
          :options="filter.options"
          @update:model-value="(value: string) => setFilter(filter.key, value)"
        />
        <div class="sm:ml-auto">
          <AppFilterSelect
            :model-value="sort"
            :label="$t('research.keywords.filters.sort')"
            :options="sortOptions"
            @update:model-value="
              (value: string) => (sort = value as SortChoice)
            "
          />
        </div>
      </div>
    </div>

    <p v-if="basic" class="text-[13.5px] text-fg-2">
      {{ $t("research.keywords.basicCoverage") }}
    </p>

    <div class="overflow-hidden rounded-xl bg-card shadow-card">
      <div
        class="m-1.5 flex flex-wrap items-center gap-2 rounded-md bg-card-2 px-3 py-2"
        data-selection-bar
      >
        <template v-if="selected.length">
          <span class="mr-2 text-[13.5px] text-fg">{{
            $t("research.keywords.selection.count", { count: selected.length })
          }}</span>
        </template>
        <slot name="selection" />
        <button
          v-if="selected.length"
          type="button"
          class="ml-auto cursor-pointer text-[13.5px] text-blue-ink underline underline-offset-2"
          @click="selected = []"
        >
          {{ $t("research.keywords.selection.clear") }}
        </button>
      </div>
      <slot name="below-selection" />

      <div v-if="visible.length === 0" class="px-4 py-10 text-center">
        <p class="font-medium text-fg">
          {{ $t("research.keywords.noMatch.title") }}
        </p>
        <p class="mt-1 text-[13.5px] text-fg-2">
          {{
            $t("research.keywords.noMatch.text", {
              total: formatFigure(rows.length, locale),
            })
          }}
        </p>
        <RhButton
          variant="secondary"
          class="mt-3"
          @click="filters = noFilters()"
        >
          {{ $t("research.keywords.noMatch.reset") }}
        </RhButton>
      </div>

      <template v-else>
        <div class="overflow-x-auto">
          <table class="w-full min-w-[860px] text-sm">
            <thead>
              <tr class="border-b border-line text-[13px] text-fg-2">
                <th class="sticky left-0 z-10 w-10 bg-card px-3 py-2 text-left">
                  <input
                    type="checkbox"
                    class="size-4 accent-fg"
                    :checked="allSelected"
                    :aria-label="$t('research.keywords.selection.all')"
                    @change="toggleAll"
                  />
                </th>
                <th class="px-3 py-2 text-left font-medium">
                  {{ $t("research.keywords.columns.keyword") }}
                </th>
                <th
                  v-for="column in columns"
                  :key="column.key"
                  class="px-3 py-2 font-medium whitespace-nowrap"
                  :class="column.key === 'intent' ? 'text-left' : 'text-right'"
                >
                  {{ $t(`research.keywords.columns.${column.key}`) }}
                  <span
                    v-if="column.sub"
                    class="block text-[12px] font-normal text-fg-3"
                    >{{ column.sub }}</span
                  >
                </th>
                <th class="px-3 py-2">
                  <span class="sr-only">{{
                    $t("research.keywords.viewSerp")
                  }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="{ row, sub } in lines"
                :key="`${sub}:${row.normalizedKeyword}`"
                class="border-b border-line-soft last:border-b-0"
                :class="
                  sub
                    ? 'bg-card-2 text-fg-2'
                    : isSelected(row)
                      ? 'bg-blue/8'
                      : ''
                "
                :data-row="sub ? 'variant' : 'keyword'"
              >
                <td class="sticky left-0 z-10 bg-card px-3 py-2.5">
                  <input
                    v-if="!sub"
                    type="checkbox"
                    class="size-4 accent-fg"
                    :checked="isSelected(row)"
                    :aria-label="row.keyword"
                    @change="toggle(row)"
                  />
                </td>
                <td class="px-3 py-2.5">
                  <div
                    class="flex flex-wrap items-center gap-x-2 gap-y-1"
                    :class="sub ? 'pl-8' : 'text-fg'"
                  >
                    <span>{{ row.keyword }}</span>
                    <RhChip v-if="row.isTracked" tone="blue">{{
                      $t("research.keywords.tracked")
                    }}</RhChip>
                    <RhChip v-if="row.isSaved">{{
                      $t("research.keywords.savedChip")
                    }}</RhChip>
                    <button
                      v-if="!sub && row.variants?.length"
                      type="button"
                      class="inline-flex cursor-pointer items-center gap-1 text-[12.5px] text-blue-ink"
                      :aria-expanded="expanded.includes(row.normalizedKeyword)"
                      @click="toggleVariants(row.normalizedKeyword)"
                    >
                      {{
                        $t(
                          "research.keywords.variants",
                          { count: row.variants.length },
                          row.variants.length,
                        )
                      }}
                      <Icon
                        :name="
                          expanded.includes(row.normalizedKeyword)
                            ? 'lucide:chevron-up'
                            : 'lucide:chevron-down'
                        "
                        class="size-3.5"
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                  <p
                    v-if="!sub && problemText(row)"
                    class="mt-0.5 flex items-center gap-1.5 text-[12px] text-fg-3"
                  >
                    <Icon
                      name="lucide:info"
                      class="size-3 shrink-0"
                      aria-hidden="true"
                    />
                    {{ problemText(row) }}
                  </p>
                </td>
                <td :class="NUMBER">
                  <span class="inline-flex items-center justify-end gap-2.5">
                    <span
                      v-if="!sub && row.volume"
                      class="h-1.5 rounded-full bg-blue max-sm:hidden"
                      :style="{
                        width: `${Math.max(6, (row.volume / maxVolume) * 72)}px`,
                      }"
                      aria-hidden="true"
                    />
                    {{ formatFigure(row.volume, locale) }}
                  </span>
                </td>
                <td :class="NUMBER">{{ formatCpc(row.cpc, locale) }}</td>
                <td :class="NUMBER">
                  {{ formatFigure(row.competition, locale, 2) }}
                </td>
                <template v-if="!basic">
                  <td :class="NUMBER">
                    <span class="inline-flex items-center justify-end gap-2.5">
                      {{ formatFigure(row.difficulty, locale) }}
                      <span
                        v-if="!sub && row.difficulty !== null"
                        class="h-1.5 w-11 overflow-hidden rounded-full bg-track max-sm:hidden"
                        aria-hidden="true"
                      >
                        <span
                          class="block h-full rounded-full bg-blue"
                          :style="{ width: `${row.difficulty}%` }"
                        />
                      </span>
                    </span>
                  </td>
                  <td class="px-3 py-2.5">
                    <RhChip v-if="row.intent">{{
                      $t(`intent.${row.intent}`)
                    }}</RhChip>
                  </td>
                </template>
                <td class="px-3 py-2.5 text-right whitespace-nowrap">
                  <AppCapabilityGate v-if="!sub" capability="project.spend"
                    ><button
                      type="button"
                      class="cursor-pointer text-[13.5px] text-blue-ink underline underline-offset-2"
                      @click="$emit('serp', row.keyword)"
                    >
                      {{ $t("research.keywords.viewSerp") }}
                    </button></AppCapabilityGate
                  >
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <ResearchPager
          v-model:page-size="pageSize"
          :page="slice.page"
          :total="visible.length"
          @update:page="(value: number) => (page = value)"
        />
      </template>
    </div>
  </section>
</template>
