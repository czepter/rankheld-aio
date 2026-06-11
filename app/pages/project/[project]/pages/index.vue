<script setup lang="ts">
import type { CwvStatus, PageRow } from "~/composables/useProjectData";
import { projectPagePath } from "~/utils/project-page-paths";
import {
  displayUrl,
  formatInt,
  metricChangeTone,
  formatOptionalPosition,
  formatPct,
  formatPosition,
} from "~/utils/prototype-format";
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
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_DEVICE_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";

definePageMeta({ middleware: "auth", layout: "app", title: "Seiten" });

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
  route.query.dimension === "device" || route.query.dimension === "country"
    ? route.query.dimension
    : "page",
);
const { pages, pagesSummary, performanceSummary } = await useProjectData(
  projectId,
  projectDataFilters,
);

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

const pageRows = computed(() =>
  filtered.value.map((p) => ({
    page: pageTitle(p.url, p.title),
    clicks: formatInt(p.clicks),
    impressions: formatInt(p.impressions),
    ctr: formatPct(p.ctr),
    position: formatOptionalPosition(p.position),
    cwv: cwvStatusLabel(cwvStatusForUrl(p.url)),
    trend: formatTrend(p.change ?? 0),
    keywords: "Kontext",
    to: pagePath(p),
  })),
);

const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "cwv", label: "Core Web Vitals", align: "center" as const },
  { key: "trend", label: "Trend", align: "right" as const },
  { key: "keywords", label: "Keywords", align: "right" as const },
];

const rowDestination = (row: Record<string, string | number>) =>
  typeof row.to === "string" ? row.to : undefined;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  {
    label:
      dimension.value === "device"
        ? "Geräte"
        : dimension.value === "country"
          ? "Länder"
          : "Seiten",
  },
]);

const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const performancePath = (path: string) =>
  localePath(`${path}?${filterQueryString.value}`);

const performanceTabsWithPagesActive = computed(() => [
  { label: "Übersicht", to: performancePath(`/project/${projectId}`) },
  {
    label: "Suchanfragen",
    to: performancePath(`/project/${projectId}/queries`),
  },
  { label: "Gruppen", to: performancePath(`/project/${projectId}/groups`) },
  {
    label: "Seiten",
    to: performancePath(`/project/${projectId}/pages`),
    active: dimension.value === "page",
  },
  {
    label: "Geräte",
    to: localePath(
      `/project/${projectId}/pages?${new URLSearchParams({
        ...normalizedFilterQuery.value,
        dimension: "device",
      }).toString()}`,
    ),
    active: dimension.value === "device",
  },
  {
    label: "Länder",
    to: localePath(
      `/project/${projectId}/pages?${new URLSearchParams({
        ...normalizedFilterQuery.value,
        dimension: "country",
      }).toString()}`,
    ),
    active: dimension.value === "country",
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

const updateHttpStatusFilter = async (value: HttpStatusFilter) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      httpStatus: activeHttpStatusFilter.value === value ? undefined : value,
    },
  });
};

const pagePath = (page: PageRow) =>
  localePath(`${projectPagePath(projectId, page)}?${filterQueryString.value}`);

const pageIndexByUrl = computed(
  () => new Map(pages.value.map((page, index) => [page.url, index])),
);

const stablePageIndex = (url: string) => pageIndexByUrl.value.get(url) ?? 0;

function cwvStatusForIndex(index: number): CwvStatus {
  return index % 7 === 0
    ? "poor"
    : index % 3 === 0
      ? "needs-improvement"
      : "good";
}

const cwvStatusForUrl = (url: string) =>
  cwvStatusForIndex(stablePageIndex(url));

const cwvStatusLabel = (status: CwvStatus) => {
  const labels = {
    good: "Gut",
    "needs-improvement": "Verbesserung nötig",
    poor: "Schlecht",
  };

  return labels[status];
};

const formatTrend = (change: number) =>
  change > 0 ? `↑ +${change}` : change < 0 ? `↓ ${change}` : "0";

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

const httpStatusCardClass = (value: HttpStatusFilter) => [
  "block text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
  activeHttpStatusFilter.value === value
    ? "bg-primary/10 [&>div]:border-primary"
    : "hover:bg-secondary/40",
];
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="
        dimension === 'device'
          ? 'Geräte'
          : dimension === 'country'
            ? 'Länder'
            : 'Seiten'
      "
      :crumbs="crumbs"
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
    <AppPrototypeTabs :tabs="performanceTabsWithPagesActive" />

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

      <div
        class="grid grid-cols-2 gap-0 overflow-hidden rounded-md border border-border md:grid-cols-4 xl:grid-cols-7"
      >
        <AppMetricCard
          label="Seiten Top 10"
          :value="formatInt(pagesSummary.top10Pages)"
          tone="success"
        />
        <AppMetricCard
          label="Entdeckte Seiten"
          :value="formatInt(pagesSummary.totalDiscoveredPages)"
        />
        <button
          type="button"
          :class="httpStatusCardClass('2xx')"
          :aria-pressed="activeHttpStatusFilter === '2xx'"
          @click="updateHttpStatusFilter('2xx')"
        >
          <AppMetricCard
            label="HTTP 2xx"
            :value="formatInt(statusDistribution['2xx'])"
            tone="success"
          />
        </button>
        <button
          type="button"
          :class="httpStatusCardClass('3xx')"
          :aria-pressed="activeHttpStatusFilter === '3xx'"
          @click="updateHttpStatusFilter('3xx')"
        >
          <AppMetricCard
            label="HTTP 3xx"
            :value="formatInt(statusDistribution['3xx'])"
            tone="warning"
          />
        </button>
        <button
          type="button"
          :class="httpStatusCardClass('4xx')"
          :aria-pressed="activeHttpStatusFilter === '4xx'"
          @click="updateHttpStatusFilter('4xx')"
        >
          <AppMetricCard
            label="HTTP 4xx"
            :value="formatInt(statusDistribution['4xx'])"
            tone="danger"
          />
        </button>
        <button
          type="button"
          :class="httpStatusCardClass('5xx')"
          :aria-pressed="activeHttpStatusFilter === '5xx'"
          @click="updateHttpStatusFilter('5xx')"
        >
          <AppMetricCard
            label="HTTP 5xx"
            :value="formatInt(statusDistribution['5xx'])"
            tone="danger"
          />
        </button>
        <button
          type="button"
          :class="httpStatusCardClass('unknown')"
          :aria-pressed="activeHttpStatusFilter === 'unknown'"
          @click="updateHttpStatusFilter('unknown')"
        >
          <AppMetricCard
            label="Unbekannt"
            :value="formatInt(statusDistribution.unknown)"
            tone="warning"
          />
        </button>
      </div>

      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="page-search" class="sr-only"> Seite filtern </label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="page-search"
              v-model="search"
              type="search"
              placeholder="Seite filtern"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>

        <template #actions>
          <Button
            as="a"
            variant="outline"
            :href="localePath(`/project/${projectId}/pages/groups?${filterQueryString}`)"
          >
            Seitengruppen
          </Button>
          <Button as="a" variant="outline" :href="pagesExportPath" download>
            Export
          </Button>
          <Button variant="outline" disabled>Spalten</Button>
        </template>
      </AppPrototypeToolbar>

      <div v-if="dimension !== 'page'" class="prototype-card p-6 text-sm">
        <p class="text-muted-foreground">
          {{
            dimension === "device"
              ? "Geräte-Daten sind im aktuellen GSC-Datenmodell noch nicht verfügbar."
              : "Länder-Daten werden über die Filter auf Suchanfragen und Seiten angewendet."
          }}
        </p>
      </div>

      <div v-else class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="pageColumns"
          :rows="pageRows"
          :row-to="rowDestination"
          :empty-text="'Keine Seiten gefunden. Verbinde die Google Search Console oder starte einen Sync.'"
        />
      </div>
    </section>
  </div>
</template>
