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
import { fullStop, rangeLabel } from "~/utils/search-console-section";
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
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";

// Vue's ESLint template parser reads a bare `|` in a template as a filter.
type NullableNumber = number | null;

definePageMeta({ middleware: "auth", layout: "app", title: "Seiten" });

const route = useRoute();
const localePath = useLocalePath();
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
const dimension = computed(() =>
  route.query.dimension === "country" ? route.query.dimension : "page",
);
const { pages, pagesSummary, pagesStatus } = await useProjectData(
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
  filtered.value.map((p) => ({
    page: pageTitle(p.url, p.title),
    clicksSort: p.clicks,
    clicksShare: barPercent(p.clicks, maxClicks.value),
    impressionsSort: p.impressions,
    ctrSort: p.ctr,
    positionSort: positionSortValue(p.position),
    clicks: formatInt(p.clicks),
    impressions: formatInt(p.impressions),
    ctr: formatPct(p.ctr),
    position: formatOptionalPosition(p.position),
    trend: knownChange(p.change),
    to: pagePath(p),
  })),
);

const pageColumns = [
  { key: "page", label: "Seite", clip: true },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Veränderung (7 T)", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const sortValueFor = (row: Record<string, TableCellValue>, columnKey: string) =>
  row[`${columnKey}Sort`];

const description = computed(() => {
  const count = readyCount(pagesState.value, pages.value.length);
  const status = activeHttpStatusFilter.value;
  const subject = status
    ? `${count} Seiten mit ${status === "unknown" ? "unbekanntem HTTP-Status" : `HTTP ${status}`}`
    : `${count} Seiten`;
  return fullStop(
    `${subject}: ihre Klicks und Positionen ${rangeLabel(performanceFilters.value)}`,
  );
});

const emptyText = computed(() =>
  emptyRowsText({
    loaded: pages.value.length,
    /* The server applies the HTTP filter, so an empty feed may be its doing. */
    serverFiltered: activeHttpStatusFilter.value !== null,
    noData:
      "Keine Seiten gefunden. Verbinde die Google Search Console oder starte einen Sync.",
  }),
);

const sumText = computed(
  () => `Summe ${formatInt(sumOf(filtered.value.map((p) => p.clicks)))} Klicks`,
);

const resetKey = computed(
  () =>
    `${filterQueryString.value}|${activeHttpStatusFilter.value ?? ""}|${dimension.value}|${search.value}`,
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

const pagesExportPath = computed(
  () =>
    `/api/projects/${encodeURIComponent(projectId)}/pages?${new URLSearchParams(
      {
        ...normalizedFilterQuery.value,
        ...(activeHttpStatusFilter.value
          ? { httpStatus: activeHttpStatusFilter.value }
          : {}),
      },
    ).toString()}`,
);

const statusDistribution = computed(
  () => pagesSummary.value.httpStatusDistribution,
);

// Spec 6.3 finding 2. Search-Console rows whose URL matches no page of this
// project are left out of the table entirely, so its clicks used to add up to
// less than the property's without anything on screen saying so. They are not
// folded into a page — there is no page to fold them into — they are declared.
const unattributedPageRows = computed(() => pagesSummary.value.unattributed);

const unattributedPageText = computed(
  () =>
    `${formatInt(unattributedPageRows.value.clicks)} Klicks aus ${formatInt(unattributedPageRows.value.rows)} Search-Console-Zeilen sind keiner erfassten Seite zugeordnet und fehlen in dieser Tabelle.`,
);

const HTTP_BUCKETS: Array<{ key: HttpStatusFilter; label: string }> = [
  { key: "2xx", label: "HTTP 2xx" },
  { key: "3xx", label: "HTTP 3xx" },
  { key: "4xx", label: "HTTP 4xx" },
  { key: "5xx", label: "HTTP 5xx" },
  { key: "unknown", label: "Unbekannt" },
];

const stripItems = computed(() => [
  {
    key: "discovered",
    label: "Entdeckte Seiten",
    value: readyCount(
      pagesState.value,
      pagesSummary.value.totalDiscoveredPages,
    ),
  },
  ...HTTP_BUCKETS.map(({ key, label }) => ({
    key,
    label,
    value: readyCount(pagesState.value, statusDistribution.value[key]),
    pressed: activeHttpStatusFilter.value === key,
  })),
]);
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader
      :title="dimension === 'country' ? 'Länder' : 'Seiten'"
      :description="description"
    >
      <template #actions>
        <AppPrototypeDateRangeFilter
          label="Zeitraum"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <RhButton variant="secondary" :href="pagesExportPath" download>
          Export
        </RhButton>
      </template>
    </RhPageHeader>

    <RhFilterStrip
      class="mt-[26px]"
      label="Seiten nach HTTP-Status filtern"
      :items="stripItems"
      @toggle="updateHttpStatusFilter($event as HttpStatusFilter)"
    />

    <RhFilterBar class="mt-[22px]">
      <RhSearchField v-model="search" label="Seite filtern" />
      <AppPrototypeSelectFilter
        label="Land"
        :model-value="performanceFilters.country"
        :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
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
          Seitengruppen
        </RhButton>
      </template>
    </RhFilterBar>

    <RhCard v-if="dimension === 'country'" class="mt-3.5 text-sm text-fg-2">
      Länder-Daten werden über die Filter auf Suchanfragen und Seiten
      angewendet.
    </RhCard>

    <RhListTable
      v-else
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
    >
      <template #cell-clicks="{ row }">
        <RhBarCell
          :value="String(row.clicks)"
          :percent="Number(row.clicksShare)"
        />
      </template>
      <template #cell-trend="{ row }">
        <AppRankDeltaCell :change="row.trend as NullableNumber" />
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
