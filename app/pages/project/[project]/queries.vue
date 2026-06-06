<script setup lang="ts">
import {
  displayUrl,
  formatInt,
  metricChangeTone,
  formatOptionalPosition,
  formatPct,
  formatPosition,
} from "~/utils/prototype-format";
import {
  projectKeywordQueryPath,
  type ProjectKeywordQueryPathRow,
} from "~~/shared/utils/project-keyword-query-paths";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_DEVICE_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const normalizedFilterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const { queries, performanceSummary } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);

const search = ref("");

const filtered = computed(() =>
  search.value
    ? queries.value.filter((q) =>
        q.query.toLowerCase().includes(search.value.toLowerCase()),
      )
    : queries.value,
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Suchanfragen" },
]);

const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const performancePath = (path: string) =>
  localePath(`${path}?${filterQueryString.value}`);

const performanceTabsWithQueriesActive = computed(() => [
  { label: "Übersicht", to: performancePath(`/project/${projectId}`) },
  {
    label: "Suchanfragen",
    to: performancePath(`/project/${projectId}/queries`),
    active: true,
  },
  { label: "Seiten", to: performancePath(`/project/${projectId}/pages`) },
  {
    label: "Geräte",
    to: localePath(
      `/project/${projectId}/pages?${new URLSearchParams({
        ...normalizedFilterQuery.value,
        dimension: "device",
      }).toString()}`,
    ),
  },
  {
    label: "Länder",
    to: localePath(
      `/project/${projectId}/pages?${new URLSearchParams({
        ...normalizedFilterQuery.value,
        dimension: "country",
      }).toString()}`,
    ),
  },
]);

const updatePerformanceFilters = async (
  nextFilters: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      ...projectPerformanceFiltersToQuery({
        ...performanceFilters.value,
        ...nextFilters,
      }),
    },
  });
};

const updatePerformanceFilter = async (
  key: "searchType" | "country" | "device",
  value: string,
) =>
  updatePerformanceFilters({
    [key]: value,
  } as Partial<ProjectPerformanceFilters>);

const keywordPath = (query: ProjectKeywordQueryPathRow) =>
  localePath(
    `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
  );

const formatTrend = (change: number | null) =>
  change === null ? "—" : `${change >= 0 ? "+" : ""}${change}`;

const queryRows = computed(() =>
  filtered.value.map((q) => ({
    query: q.query,
    clicks: formatInt(q.clicks),
    impressions: formatInt(q.impressions),
    ctr: formatPct(q.ctr),
    position: formatOptionalPosition(q.position),
    trend: formatTrend(q.change),
    targetPage: q.targetPage?.url
      ? displayUrl(q.targetPage.url)
      : "Nicht verfügbar",
    firstSeen: formatOptionalDate(q.firstSeenDate),
    lastSeen: formatOptionalDate(q.lastSeenDate),
    to: keywordPath(q),
  })),
);

const queryColumns = [
  { key: "query", label: "Suchanfrage" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Trend", align: "right" as const },
  { key: "targetPage", label: "Ziel-Seite" },
  { key: "firstSeen", label: "Erste Daten", align: "right" as const },
  { key: "lastSeen", label: "Letzte Daten", align: "right" as const },
];

const rowDestination = (row: Record<string, string | number>) =>
  typeof row.to === "string" ? row.to : undefined;

const dateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function formatOptionalDate(value: string | null) {
  if (!value) return "Nicht verfügbar";

  const date = new Date(`${value}T00:00:00.000Z`);

  return Number.isNaN(date.getTime())
    ? "Nicht verfügbar"
    : dateLabelFormatter.format(date);
}

const queriesExportPath = computed(
  () =>
    `/api/projects/${encodeURIComponent(projectId)}/queries?${filterQueryString.value}`,
);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Suchanfragen" :crumbs="crumbs">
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
        <AppPrototypeSelectFilter
          label="Gerät"
          :model-value="performanceFilters.device"
          :options="PROJECT_PERFORMANCE_DEVICE_OPTIONS"
          @update:model-value="updatePerformanceFilter('device', $event)"
        />
        <AppPrototypeSelectFilter
          label="Land"
          :model-value="performanceFilters.country"
          :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
          @update:model-value="updatePerformanceFilter('country', $event)"
        />
        <AppPrototypeSelectFilter
          label="Suchtyp"
          :model-value="performanceFilters.searchType"
          :options="PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS"
          @update:model-value="updatePerformanceFilter('searchType', $event)"
        />
      </template>
    </AppPrototypePageHeader>
    <AppPrototypeTabs :tabs="performanceTabsWithQueriesActive" />

    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-4 gap-0 overflow-hidden rounded-md border border-border"
      >
        <AppMetricCard
          label="Klicks"
          :value="formatInt(performanceSummary.clicks)"
          :change="performanceSummary.clicksDelta"
          :tone="metricChangeTone(performanceSummary.clicksDelta)"
        />
        <AppMetricCard
          label="Impressionen"
          :value="formatInt(performanceSummary.impressions)"
          :change="performanceSummary.impressionsDelta"
          :tone="metricChangeTone(performanceSummary.impressionsDelta)"
        />
        <AppMetricCard
          label="CTR"
          :value="formatPct(performanceSummary.ctr)"
          :change="performanceSummary.ctrDelta"
          :tone="metricChangeTone(performanceSummary.ctrDelta)"
        />
        <AppMetricCard
          label="Ø Position"
          :value="formatPosition(performanceSummary.position)"
          :change="performanceSummary.positionDelta"
          :tone="
            metricChangeTone(performanceSummary.positionDelta, {
              lowerIsBetter: true,
            })
          "
        />
      </div>

      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="query-search" class="sr-only">
              Suchanfrage filtern
            </label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="query-search"
              v-model="search"
              type="search"
              placeholder="Suchanfrage filtern"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>

        <template #actions>
          <Button as="a" variant="outline" :href="queriesExportPath" download>
            Export
          </Button>
          <Button variant="outline" disabled>Spalten</Button>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="queryColumns"
          :rows="queryRows"
          :row-to="rowDestination"
          :empty-text="'Keine Suchanfragen gefunden. Verbinde die Google Search Console oder starte einen Sync.'"
        />
      </div>
    </section>
  </div>
</template>
