<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import type { ProjectPageListItem } from "~/composables/useProjectData";
import { projectPagePath } from "~/utils/project-page-paths";
import {
  displayUrl,
  formatInt,
  formatOptionalPosition,
  formatPct,
} from "~/utils/prototype-format";
import {
  barPercent,
  emptyRowsText,
  knownChange,
  largest,
  positionSortValue,
  readyCount,
  sumOf,
} from "~/utils/rh-list";
import { fullStop } from "~/utils/search-console-section";
import { formatAxisDay } from "~/utils/rh-chart";
import { sectionState } from "~/utils/section-state";
import {
  normalizeHttpStatusFilter,
  pageMatchesHttpStatus,
} from "~/utils/project-page-status";
import type { HttpStatusFilter } from "~/utils/project-page-status";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  DEFAULT_PROJECT_PERFORMANCE_FILTERS,
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
  translatedCountryOptions,
} from "~/utils/project-performance-filters";
import { downloadFile } from "~/utils/download-file";
import { gscPagesTable } from "~~/shared/exports/search-console";
import { exportFileName, serializeCsv } from "~~/shared/utils/table-export";

// Vue's ESLint template parser reads a bare `|` in a template as a filter.
type NullableNumber = number | null;

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.searchConsole.pages",
});

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const listLabels = useRhListLabels();
const countryOptions = computed(() => translatedCountryOptions(t));
const projectId = route.params.project as string;
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const visiblePerformanceFilterQuery = (
  filters: Partial<ProjectPerformanceFilters>,
) => {
  const query = projectPerformanceFiltersToQuery({
    ...performanceFilters.value,
    ...filters,
    searchType: DEFAULT_PROJECT_PERFORMANCE_FILTERS.searchType,
    device: DEFAULT_PROJECT_PERFORMANCE_FILTERS.device,
  });

  return {
    country: query.country,
    startDate: query.startDate,
    endDate: query.endDate,
    compare: query.compare,
  };
};
const normalizedFilterQuery = computed(() => visiblePerformanceFilterQuery({}));
const activeHttpStatusFilter = computed(() =>
  normalizeHttpStatusFilter(route.query.httpStatus),
);
const projectDataFilters = computed(() => ({
  ...normalizedFilterQuery.value,
  ...(activeHttpStatusFilter.value
    ? { httpStatus: activeHttpStatusFilter.value }
    : {}),
}));
const { pages, pagesSummary, pagesStatus, projects } = await useProjectData(
  projectId,
  projectDataFilters,
);
const pagesState = computed(() => sectionState(pagesStatus.value, pages.value));

const search = ref("");
const filtered = computed(() => {
  const normalizedSearch = search.value.trim().toLowerCase();

  return pages.value.filter((p) => {
    const matchesSearch =
      normalizedSearch.length === 0 ||
      `${p.title ?? ""} ${p.url}`.toLowerCase().includes(normalizedSearch);

    return (
      matchesSearch && pageMatchesHttpStatus(p, activeHttpStatusFilter.value)
    );
  });
});

const maxClicks = computed(() => largest(pages.value.map((p) => p.clicks)));

const pageRows = computed(() =>
  filtered.value.map((p, index) => ({
    /* Which entry of `filtered` this is, for the export. */
    index,
    page: pageTitle(p.url, p.title),
    isNew: p.isNew ? 1 : 0,
    clicksSort: p.clicks,
    clicksShare: barPercent(p.clicks, maxClicks.value),
    impressionsSort: p.impressions,
    ctrSort: p.ctr,
    positionSort: positionSortValue(p.position),
    clicks: formatInt(p.clicks, locale.value),
    impressions: formatInt(p.impressions, locale.value),
    ctr: formatPct(p.ctr, locale.value),
    position: formatOptionalPosition(p.position, locale.value),
    trend: knownChange(p.change),
    to: pagePath(p),
  })),
);

const pageColumns = computed(() => [
  { key: "page", label: t("exports.columns.page"), clip: true },
  {
    key: "clicks",
    label: t("searchConsole.kpi.clicks"),
    align: "right" as const,
  },
  {
    key: "impressions",
    label: t("searchConsole.kpi.impressions"),
    align: "right" as const,
  },
  { key: "ctr", label: t("searchConsole.kpi.ctr"), align: "right" as const },
  {
    key: "position",
    label: t("searchConsole.kpi.position"),
    align: "right" as const,
  },
  {
    key: "trend",
    label: t("exports.columns.change7d"),
    align: "right" as const,
  },
]);

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const sortValueFor = (row: Record<string, TableCellValue>, columnKey: string) =>
  row[`${columnKey}Sort`];

const description = computed(() => {
  const count = readyCount(pagesState.value, pages.value.length, locale.value);
  const status = activeHttpStatusFilter.value;
  const key = !status
    ? "count"
    : status === "unknown"
      ? "countUnknownStatus"
      : "countStatus";
  const subject = t(
    `searchConsole.pagesList.${key}`,
    { count, status },
    pages.value.length,
  );
  const range = t("searchConsole.range", {
    from: formatAxisDay(performanceFilters.value.startDate, locale.value),
    to: formatAxisDay(performanceFilters.value.endDate, locale.value),
  });
  return fullStop(`${subject} ${range}`);
});

const emptyText = computed(() =>
  emptyRowsText({
    loaded: pages.value.length,
    /* The server applies the HTTP filter, so an empty feed may be its doing. */
    serverFiltered: activeHttpStatusFilter.value !== null,
    noData: t("searchConsole.pagesList.empty"),
    noMatch: t("list.noMatch"),
  }),
);

const sumText = computed(() =>
  t("searchConsole.sumClicks", {
    count: formatInt(sumOf(filtered.value.map((p) => p.clicks)), locale.value),
  }),
);

const resetKey = computed(
  () =>
    `${filterQueryString.value}|${activeHttpStatusFilter.value ?? ""}|${search.value}`,
);

const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const updatePerformanceFilters = async (
  nextFilters: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      searchType: undefined,
      device: undefined,
      ...visiblePerformanceFilterQuery(nextFilters),
    },
  });
};

const updatePerformanceFilter = async (key: "country", value: string) =>
  updatePerformanceFilters({
    [key]: value,
  } as Partial<ProjectPerformanceFilters>);

const updateHttpStatusFilter = async (value: HttpStatusFilter) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      httpStatus: activeHttpStatusFilter.value === value ? undefined : value,
    },
  });
};

const pagePath = (page: ProjectPageListItem) =>
  localePath(`${projectPagePath(projectId, page)}?${filterQueryString.value}`);

const pageTitle = (url: string, title?: string) => title ?? displayUrl(url);

const listTable = ref<{
  sortedRows: () => Array<Record<string, TableCellValue>>;
}>();

/* The table on screen: its filters, its sort, all of its pages. */
function exportCsv() {
  const rows = (listTable.value?.sortedRows() ?? []).map((row) => {
    const p = filtered.value[Number(row.index)]!;
    return {
      title: pageTitle(p.url, p.title),
      url: p.url,
      clicks: p.clicks,
      impressions: p.impressions,
      ctr: p.ctr,
      position: p.position,
      change: knownChange(p.change),
    };
  });
  const project = projects.value.find((item) => item.id === projectId);
  downloadFile(
    new Blob([serializeCsv(gscPagesTable.columns, rows, (key) => t(key))], {
      type: "text/csv;charset=utf-8",
    }),
    exportFileName(
      project?.name ?? "",
      gscPagesTable.key,
      performanceFilters.value.startDate,
      performanceFilters.value.endDate,
      "csv",
    ),
  );
}

const statusDistribution = computed(
  () => pagesSummary.value.httpStatusDistribution,
);

// Spec 6.3 finding 2. Search-Console rows whose URL matches no page of this
// project are left out of the table entirely, so its clicks used to add up to
// less than the property's without anything on screen saying so. They are not
// folded into a page — there is no page to fold them into — they are declared.
const unattributedPageRows = computed(() => pagesSummary.value.unattributed);

const unattributedPageText = computed(() =>
  t("searchConsole.pagesList.unattributed", {
    clicks: formatInt(unattributedPageRows.value.clicks, locale.value),
    rows: formatInt(unattributedPageRows.value.rows, locale.value),
  }),
);

const HTTP_BUCKETS: HttpStatusFilter[] = [
  "2xx",
  "3xx",
  "4xx",
  "5xx",
  "unknown",
];

const stripItems = computed(() => [
  {
    key: "discovered",
    label: t("searchConsole.pagesList.discovered"),
    value: readyCount(
      pagesState.value,
      pagesSummary.value.totalDiscoveredPages,
      locale.value,
    ),
  },
  ...HTTP_BUCKETS.map((key) => ({
    key,
    label: key === "unknown" ? t("intent.unknown") : `HTTP ${key}`,
    value: readyCount(
      pagesState.value,
      statusDistribution.value[key],
      locale.value,
    ),
    pressed: activeHttpStatusFilter.value === key,
  })),
]);
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader
      :title="$t('nav.searchConsole.pages')"
      :description="description"
    >
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="$t('gscPeriod.label')"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <RhButton
          variant="secondary"
          :disabled="pagesState !== 'ready'"
          @click="exportCsv"
        >
          {{ $t("searchConsole.export") }}
        </RhButton>
      </template>
    </RhPageHeader>

    <RhFilterStrip
      class="mt-[26px]"
      :label="$t('searchConsole.pagesList.statusFilter')"
      :items="stripItems"
      @toggle="updateHttpStatusFilter($event as HttpStatusFilter)"
    />

    <RhFilterBar class="mt-[22px]">
      <RhSearchField
        v-model="search"
        :label="$t('searchConsole.pagesList.filter')"
      />
      <AppPrototypeSelectFilter
        :label="$t('detail.common.country')"
        :model-value="performanceFilters.country"
        :options="countryOptions"
        @update:model-value="updatePerformanceFilter('country', $event)"
      />
      <template #actions>
        <RhButton
          variant="secondary"
          :to="
            localePath(
              `/project/${projectId}/onpage/pages/groups?${filterQueryString}`,
            )
          "
        >
          {{ $t("nav.onpage.pageGroups") }}
        </RhButton>
      </template>
    </RhFilterBar>

    <RhListTable
      ref="listTable"
      class="mt-3.5"
      :columns="pageColumns"
      :rows="pageRows"
      :state="pagesState"
      :reset-key="resetKey"
      :sum-text="sumText"
      :row-to="rowDestination"
      :sort-value-for="sortValueFor"
      :initial-sort="{ columnKey: 'clicks', direction: 'desc' }"
      :empty-text="emptyText"
      :labels="listLabels"
    >
      <template #cell-page="{ row }">
        <span class="flex items-center gap-2">
          <span class="rh-clip rh-clip-min" :title="String(row.page)">
            {{ row.page }}
          </span>
          <AppNewBadge v-if="row.isNew" />
        </span>
      </template>
      <template #cell-clicks="{ row }">
        <RhBarCell
          :value="String(row.clicks)"
          :percent="Number(row.clicksShare)"
        />
      </template>
      <template #cell-trend="{ row }">
        <AppRankDeltaCell
          :change="row.trend as NullableNumber"
          :locale="locale"
        />
      </template>
      <template
        v-if="pagesState === 'ready' && unattributedPageRows.rows > 0"
        #note
      >
        <p class="border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2">
          {{ unattributedPageText }}
        </p>
      </template>
    </RhListTable>
  </div>
</template>
