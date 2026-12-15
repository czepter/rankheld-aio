<script setup lang="ts">
import {
  MEASURE_STATUS_FILTERS,
  MEASURE_SORTS,
  type MeasureFilters,
  type MeasureOption,
} from "~/utils/measures";
import { MEASURE_PRIORITIES } from "~~/shared/types/measures";

/* The bar above the list: search, four filters, the sort on the right. */
const props = defineProps<{
  filters: MeasureFilters;
  keywords: MeasureOption[];
  pages: MeasureOption[];
}>();

const emit = defineEmits<{ change: [change: Partial<MeasureFilters>] }>();

const search = defineModel<string>("search", { required: true });

const { t } = useI18n();

const statusOptions = computed(() =>
  MEASURE_STATUS_FILTERS.map((value) => ({
    value,
    label:
      value === "open"
        ? t("measures.list.filters.statusOpen")
        : value === "all"
          ? t("measures.list.filters.statusAll")
          : t(`measures.status.${value}`),
  })),
);
const priorityOptions = computed(() => [
  ...[...MEASURE_PRIORITIES].reverse().map((value) => ({
    value,
    label: t(`measures.priority.${value}`),
  })),
  { value: "none", label: t("measures.list.filters.none") },
]);
const SORT_LABEL: Record<MeasureFilters["sort"], string> = {
  priority: "measures.list.filters.sortPriority",
  newest: "measures.list.filters.sortNewest",
  oldest: "measures.list.filters.sortOldest",
};
const sortOptions = computed(() =>
  MEASURE_SORTS.map((value) => ({ value, label: t(SORT_LABEL[value]) })),
);
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <RhSearchField
      v-model="search"
      :label="$t('measures.list.filters.search')"
    />
    <AppFilterSelect
      :label="$t('measures.list.filters.status')"
      :options="statusOptions"
      :model-value="props.filters.status"
      @update:model-value="
        emit('change', { status: $event as MeasureFilters['status'] })
      "
    />
    <AppFilterSelect
      :label="$t('measures.list.filters.keyword')"
      :all-label="$t('measures.list.filters.all')"
      :options="keywords"
      :model-value="props.filters.keyword"
      @update:model-value="emit('change', { keyword: $event })"
    />
    <AppFilterSelect
      :label="$t('measures.list.filters.page')"
      :all-label="$t('measures.list.filters.all')"
      :options="pages"
      :model-value="props.filters.page"
      @update:model-value="emit('change', { page: $event })"
    />
    <AppFilterSelect
      :label="$t('measures.list.filters.priority')"
      :all-label="$t('measures.list.filters.all')"
      :options="priorityOptions"
      :model-value="props.filters.priority"
      @update:model-value="
        emit('change', { priority: $event as MeasureFilters['priority'] })
      "
    />
    <div class="md:ml-auto">
      <AppFilterSelect
        :label="$t('measures.list.filters.sort')"
        :options="sortOptions"
        :model-value="props.filters.sort"
        @update:model-value="
          emit('change', { sort: $event as MeasureFilters['sort'] })
        "
      />
    </div>
  </div>
</template>
