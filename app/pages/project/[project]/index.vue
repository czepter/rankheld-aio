<script setup lang="ts">
import {
  displayUrl,
  formatInt,
  formatPct,
  formatPosition,
} from "~/utils/prototype-format";
import { projectPagePath } from "~/utils/project-page-paths";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  getProjectPerformancePeriodDateRange,
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_DEVICE_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";

definePageMeta({
  middleware: "auth",
  layout: "app",
});

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const gscStatus = computed(() =>
  typeof route.query.gsc === "string" ? route.query.gsc : "",
);
const normalizedFilterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const { project, queries, pages, performanceSummary, overview } =
  await useProjectData(projectId, normalizedFilterQuery);

type OverviewData = NonNullable<typeof overview.value>;

if (!project.value) {
  throw createError({ statusCode: 404, message: "Project not found" });
}

const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const performancePath = (path: string) =>
  localePath(`${path}?${filterQueryString.value}`);

const performanceTabs = computed(() => [
  {
    label: "Übersicht",
    to: performancePath(`/project/${projectId}`),
    active: true,
  },
  {
    label: "Suchanfragen",
    to: performancePath(`/project/${projectId}/queries`),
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

const updatePerformanceFilter = async (
  key: keyof ProjectPerformanceFilters,
  value: string,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      ...projectPerformanceFiltersToQuery({
        ...performanceFilters.value,
        [key]: value,
      }),
    },
  });
};

const queryColumns = [
  { key: "query", label: "Suchanfrage" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
];

const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
];

const topQueries = computed<OverviewData["topQueries"] | typeof queries.value>(
  () => overview.value?.topQueries ?? queries.value,
);

const topPages = computed<OverviewData["topPages"] | typeof pages.value>(() =>
  (overview.value?.topPages ?? pages.value).filter(
    (page) => typeof page.id === "string" && page.id.length > 0,
  ),
);

const topQueryRows = computed(() =>
  topQueries.value.slice(0, 8).map((query) => ({
    query: query.query,
    clicks: formatInt(query.clicks),
    ctr: formatPct(query.ctr),
    position: formatPosition(query.position),
    to: performancePath(
      `/project/${projectId}/keywords/${encodeURIComponent(query.query)}`,
    ),
  })),
);

const topPageRows = computed(() =>
  topPages.value.slice(0, 8).map((page) => ({
    page: displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    ctr: formatPct(page.ctr),
    position: formatPosition(page.position),
    to: localePath(projectPagePath(projectId, page)),
  })),
);

const rowDestination = (row: Record<string, string | number>) =>
  typeof row.to === "string" ? row.to : undefined;

const dateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function formatDateRangeLabel(start: string, end: string) {
  const startDate = new Date(`${start}T00:00:00.000Z`);
  const endDate = new Date(`${end}T00:00:00.000Z`);

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return "";
  }

  return `${dateLabelFormatter.format(startDate)} - ${dateLabelFormatter.format(endDate)}`;
}

const trendDateRangeLabel = computed(() => {
  const trend = overview.value?.trend ?? [];

  if (trend.length > 0) {
    return formatDateRangeLabel(trend[0]!.date, trend[trend.length - 1]!.date);
  }

  const range = getProjectPerformancePeriodDateRange(
    performanceFilters.value.period,
  );

  return formatDateRangeLabel(range.start, range.end);
});

const overviewExportPath = computed(
  () =>
    `/api/projects/${encodeURIComponent(projectId)}/overview?${filterQueryString.value}`,
);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Performance" />
    <AppPrototypeTabs :tabs="performanceTabs" />

    <section class="prototype-content space-y-4">
      <AppPrototypeToolbar>
        <template #filters>
          <AppPrototypeDateRangeFilter
            label="Zeitraum"
            :model-value="performanceFilters.period"
            :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
            @update:model-value="updatePerformanceFilter('period', $event)"
          />
          <AppPrototypeSelectFilter
            label="Suchtyp"
            :model-value="performanceFilters.searchType"
            :options="PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS"
            @update:model-value="updatePerformanceFilter('searchType', $event)"
          />
          <AppPrototypeSelectFilter
            label="Land"
            :model-value="performanceFilters.country"
            :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
            @update:model-value="updatePerformanceFilter('country', $event)"
          />
          <AppPrototypeSelectFilter
            label="Gerät"
            :model-value="performanceFilters.device"
            :options="PROJECT_PERFORMANCE_DEVICE_OPTIONS"
            @update:model-value="updatePerformanceFilter('device', $event)"
          />
        </template>

        <template #actions>
          <a
            :href="`/api/gsc/oauth-start?projectCuid=${encodeURIComponent(projectId)}`"
            class="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-all hover:bg-primary/90"
          >
            <Icon name="lucide:link" class="size-4" aria-hidden="true" />
            GSC verbinden
          </a>
          <Button
            as="NuxtLink"
            variant="outline"
            :to="localePath(`/project/${projectId}/settings/syncs`)"
          >
            Syncs verwalten
          </Button>
          <Button as="a" variant="outline" :href="overviewExportPath" download>
            Daten exportieren
          </Button>
        </template>
      </AppPrototypeToolbar>

      <div
        v-if="gscStatus"
        class="rounded-md border border-border bg-secondary px-4 py-3 text-sm text-muted-foreground"
      >
        <span v-if="gscStatus === 'missing-refresh-token'">
          Google hat keinen Refresh Token geliefert. Bitte starte die Verbindung
          erneut.
        </span>
        <span v-else-if="gscStatus === 'connected'">
          GSC-Property verbunden. Der Sync läuft im Hintergrund.
        </span>
        <span v-else> GSC-Status: {{ gscStatus }} </span>
      </div>

      <div
        class="grid grid-cols-4 gap-0 overflow-hidden rounded-md border border-border"
      >
        <AppMetricCard
          label="Klicks"
          :value="formatInt(performanceSummary.clicks)"
          :change="performanceSummary.clicksDelta"
          tone="success"
        />
        <AppMetricCard
          label="Impressionen"
          :value="formatInt(performanceSummary.impressions)"
          :change="performanceSummary.impressionsDelta"
          tone="success"
        />
        <AppMetricCard
          label="CTR"
          :value="formatPct(performanceSummary.ctr)"
          :change="performanceSummary.ctrDelta"
          tone="success"
        />
        <AppMetricCard
          label="Ø Position"
          :value="formatPosition(performanceSummary.position)"
          :change="performanceSummary.positionDelta"
          tone="success"
        />
      </div>

      <AppPrototypeTrendChart
        :trend="overview?.trend ?? []"
        :date-range-label="trendDateRangeLabel"
      />

      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Top Suchanfragen</h2>
            <NuxtLink
              :to="performancePath(`/project/${projectId}/queries`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Mehr anzeigen
            </NuxtLink>
          </div>
          <AppPrototypeDataTable
            :columns="queryColumns"
            :rows="topQueryRows"
            empty-text="Keine Suchanfragen gefunden. Öffne Project Settings > Syncs, um GSC-Syncs zu starten und zu beobachten."
            :row-to="rowDestination"
          />
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Top Seiten</h2>
            <NuxtLink
              :to="performancePath(`/project/${projectId}/pages`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Mehr anzeigen
            </NuxtLink>
          </div>
          <AppPrototypeDataTable
            :columns="pageColumns"
            :rows="topPageRows"
            empty-text="Keine Seiten gefunden. Öffne Project Settings > Syncs, um GSC-Syncs zu starten und zu beobachten."
            :row-to="rowDestination"
          />
        </div>
      </div>
    </section>
  </div>
</template>
