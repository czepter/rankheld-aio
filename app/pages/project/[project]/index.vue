<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import {
  displayUrl,
  formatInt,
  formatTrendChange,
  metricChangeTone,
  formatOptionalPosition,
  formatPct,
  formatPosition,
  mostExtremeTrendItems,
} from "~/utils/prototype-format";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";
import { projectKeywordGroupPath } from "~~/shared/utils/keyword-group-paths";
import { projectPagePath } from "~/utils/project-page-paths";
import type { ProjectPageListItem } from "~/composables/useProjectData";
import type { KeywordGroupListResponse } from "~~/shared/types/keyword-groups";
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
import {
  getPerformanceMetricDefinition,
  normalizePerformanceChartScale,
  normalizePerformanceMetrics,
  PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY,
  togglePerformanceMetric,
  type PerformanceChartScale,
  type PerformanceChartMetric,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";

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
const { project, queries, pages, performanceSummary, overview } =
  await useProjectData(projectId, normalizedFilterQuery);

useHead({
  title: () => project.value?.name ?? project.value?.domain ?? "Projekt",
});

type OverviewData = NonNullable<typeof overview.value>;
type OverviewPageRow = ProjectPageListItem | OverviewData["topPages"][number];
type PerformanceChartExpose = {
  openAnnotationDialog: (targetPoint?: PerformanceTrendPoint | null) => void;
};
type UserPropertyResponse = {
  key: string;
  value: unknown;
};
type UserPropertyFetchOptions = {
  body?: unknown;
  headers?: HeadersInit;
  method?: string;
};

const userPropertyFetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;
const userPropertyFetch = $fetch as <T>(
  url: string,
  options?: UserPropertyFetchOptions,
) => Promise<T>;
const selectedMetricsPropertyPath = `/api/user/properties/${encodeURIComponent(
  PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
)}`;
const selectedChartScalePropertyPath = `/api/user/properties/${encodeURIComponent(
  PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
)}`;
const trendLinePropertyPath = `/api/user/properties/${encodeURIComponent(
  PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY,
)}`;
const { data: selectedPerformanceMetricProperty } =
  await useAsyncData<UserPropertyResponse>(
    `user-property:${PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY}`,
    () =>
      userPropertyFetch<UserPropertyResponse>(
        selectedMetricsPropertyPath,
        userPropertyFetchOptions,
      ),
    {
      default: () => ({
        key: PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
        value: null,
      }),
    },
  );
const { data: selectedPerformanceChartScaleProperty } =
  await useAsyncData<UserPropertyResponse>(
    `user-property:${PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY}`,
    () =>
      userPropertyFetch<UserPropertyResponse>(
        selectedChartScalePropertyPath,
        userPropertyFetchOptions,
      ),
    {
      default: () => ({
        key: PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
        value: null,
      }),
    },
  );
const { data: performanceTrendLineProperty } =
  await useAsyncData<UserPropertyResponse>(
    `user-property:${PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY}`,
    () =>
      userPropertyFetch<UserPropertyResponse>(
        trendLinePropertyPath,
        userPropertyFetchOptions,
      ),
    {
      default: () => ({
        key: PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY,
        value: null,
      }),
    },
  );
const selectedPerformanceMetrics = ref<PerformanceChartMetric[]>(
  normalizePerformanceMetrics(selectedPerformanceMetricProperty.value?.value),
);
const normalizePersistedTrendLine = (value: unknown) => value === true;
const performanceTrendLineEnabled = ref<boolean>(
  normalizePersistedTrendLine(performanceTrendLineProperty.value?.value),
);
const normalizePersistedPerformanceChartScale = (value: unknown) =>
  typeof value === "string" ? normalizePerformanceChartScale(value) : null;
const selectedPerformanceChartScale = ref<PerformanceChartScale | null>(
  normalizePersistedPerformanceChartScale(
    selectedPerformanceChartScaleProperty.value?.value,
  ),
);
const performanceChartRef = ref<PerformanceChartExpose | null>(null);
const selectedPerformanceMetricsPending = ref(false);

if (!project.value) {
  throw createError({ statusCode: 404, message: "Project not found" });
}

const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const hasGscConnection = computed(
  () =>
    project.value?.status === "verified" || Boolean(project.value?.verifiedAt),
);

const emptyQueryDataText = computed(() =>
  hasGscConnection.value
    ? "Keine Suchanfragen im ausgewählten Zeitraum."
    : "Keine Suchanfragen gefunden. Verbinde die Google Search Console oder starte einen Sync.",
);

const emptyPageDataText = computed(() =>
  hasGscConnection.value
    ? "Keine Seiten im ausgewählten Zeitraum."
    : "Keine Seiten gefunden. Verbinde die Google Search Console oder starte einen Sync.",
);

const anonymizedQueryClicks = computed(
  () => overview.value?.anonymizedQueryClicks ?? 0,
);

const anonymizedQueryClickText = computed(
  () =>
    `${formatInt(anonymizedQueryClicks.value)} Klicks sind von Google anonymisiert und keiner Suchanfrage zugeordnet.`,
);

// Spec 6.3 finding 2. The counterpart for pages: clicks on Search-Console rows
// whose URL matches no page of this project, which are counted in the total
// but belong to no row of the table below. They used to be dropped without a
// word, so the table silently added up to less than the headline number.
const unattributedPageClicks = computed(
  () => overview.value?.unattributedPageClicks ?? 0,
);

const unattributedPageClickText = computed(
  () =>
    `${formatInt(unattributedPageClicks.value)} Klicks entfallen auf URLs, die keiner erfassten Seite zugeordnet sind.`,
);

const performancePath = (path: string) =>
  localePath(`${path}?${filterQueryString.value}`);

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

const topQueries = computed<OverviewData["topQueries"] | typeof queries.value>(
  () => overview.value?.topQueries ?? queries.value,
);

const topPages = computed<OverviewPageRow[]>(() =>
  ((overview.value?.topPages ?? pages.value) as OverviewPageRow[]).filter(
    (page) => typeof page.id === "string" && page.id.length > 0,
  ),
);

type TrendTab = "top" | "up" | "down";

const trendTabs: Array<{ key: TrendTab; label: string }> = [
  { key: "top", label: "Top" },
  { key: "up", label: "Aufwärtstrend" },
  { key: "down", label: "Abwärtstrend" },
];

const activeQueryTrendTab = ref<TrendTab>("top");
const activePageTrendTab = ref<TrendTab>("top");

const queryTrendColumns = [
  { key: "query", label: "Suchanfrage" },
  { key: "change", label: "Trend", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressions", align: "right" as const },
];

const pageTrendColumns = [
  { key: "page", label: "Seite" },
  { key: "change", label: "Trend", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressions", align: "right" as const },
];

const topQueryChanges = computed(() =>
  mostExtremeTrendItems(topQueries.value, 5),
);

const topQueryUpChanges = computed(() =>
  [...topQueries.value]
    .filter((query) => (query.change ?? 0) > 0)
    .sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
    .slice(0, 5),
);

const topQueryDownChanges = computed(() =>
  [...topQueries.value]
    .filter((query) => (query.change ?? 0) < 0)
    .sort((a, b) => (a.change ?? 0) - (b.change ?? 0))
    .slice(0, 5),
);

const topPageUpChanges = computed(() =>
  [...topPages.value]
    .filter((page) => (page.change ?? 0) > 0)
    .sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
    .slice(0, 5),
);

const topPageDownChanges = computed(() =>
  [...topPages.value]
    .filter((page) => (page.change ?? 0) < 0)
    .sort((a, b) => (a.change ?? 0) - (b.change ?? 0))
    .slice(0, 5),
);

const topQueryTrendRows = computed(() =>
  topQueryChanges.value.map((query) => ({
    query: query.query,
    clicks: formatInt(query.clicks),
    impressions: formatInt(query.impressions),
    change: formatTrendChange(query.change),
    to: localePath(
      `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
    ),
  })),
);

const topQueryUpTrendRows = computed(() =>
  topQueryUpChanges.value.map((query) => ({
    query: query.query,
    clicks: formatInt(query.clicks),
    impressions: formatInt(query.impressions),
    change: formatTrendChange(query.change),
    to: localePath(
      `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
    ),
  })),
);

const topQueryDownTrendRows = computed(() =>
  topQueryDownChanges.value.map((query) => ({
    query: query.query,
    clicks: formatInt(query.clicks),
    impressions: formatInt(query.impressions),
    change: formatTrendChange(query.change),
    to: localePath(
      `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
    ),
  })),
);

const activeQueryTrendRows = computed(() => {
  if (activeQueryTrendTab.value === "up") return topQueryUpTrendRows.value;
  if (activeQueryTrendTab.value === "down") return topQueryDownTrendRows.value;
  return topQueryTrendRows.value;
});

const queryTrendEmptyText = computed(() => {
  if (topQueries.value.length === 0) return emptyQueryDataText.value;
  if (activeQueryTrendTab.value === "up") {
    return "Keine Suchanfragen im Aufwärtstrend.";
  }
  if (activeQueryTrendTab.value === "down") {
    return "Keine Suchanfragen im Abwärtstrend.";
  }
  return emptyQueryDataText.value;
});

const topPageChanges = computed(() => mostExtremeTrendItems(topPages.value, 5));

const topPageTrendRows = computed(() =>
  topPageChanges.value.map((page) => ({
    page: page.title ?? displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    change: formatTrendChange(page.change ?? 0),
    to: localePath(projectPagePath(projectId, page)),
  })),
);

const topPageUpTrendRows = computed(() =>
  topPageUpChanges.value.map((page) => ({
    page: page.title ?? displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    change: formatTrendChange(page.change ?? 0),
    to: localePath(projectPagePath(projectId, page)),
  })),
);

const topPageDownTrendRows = computed(() =>
  topPageDownChanges.value.map((page) => ({
    page: page.title ?? displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    change: formatTrendChange(page.change ?? 0),
    to: localePath(projectPagePath(projectId, page)),
  })),
);

const activePageTrendRows = computed(() => {
  if (activePageTrendTab.value === "up") return topPageUpTrendRows.value;
  if (activePageTrendTab.value === "down") return topPageDownTrendRows.value;
  return topPageTrendRows.value;
});

const pageTrendEmptyText = computed(() => {
  if (topPages.value.length === 0) return emptyPageDataText.value;
  if (activePageTrendTab.value === "up") {
    return "Keine Seiten im Aufwärtstrend.";
  }
  if (activePageTrendTab.value === "down") {
    return "Keine Seiten im Abwärtstrend.";
  }
  return emptyPageDataText.value;
});

const groupsFetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const groupsKey = computed(
  () => `project-overview-groups:${projectId}:${filterQueryString.value}`,
);

const { data: groupsData } = await useAsyncData(
  groupsKey,
  () =>
    $fetch<KeywordGroupListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/groups?${filterQueryString.value}`,
      groupsFetchOptions,
    ),
  { default: () => ({ groups: [] }), watch: [filterQueryString] },
);

const groups = computed(() => groupsData.value.groups);

const activeGroupTrendTab = ref<TrendTab>("top");

const groupTrendColumns = [
  { key: "name", label: "Gruppe" },
  { key: "change", label: "Trend", align: "right" as const },
  { key: "keywords", label: "Keywords", align: "right" as const },
  { key: "keywordDelta", label: "Δ Keywords", align: "right" as const },
  { key: "pages", label: "Seiten", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
];

const groupToRow = (group: KeywordGroupListResponse["groups"][number]) => ({
  name: group.name,
  change: formatTrendChange(group.change ?? 0),
  keywords: group.capped
    ? `≥ ${formatInt(group.matchedQueryCount)}`
    : formatInt(group.matchedQueryCount),
  keywordDelta: formatTrendChange(group.activeKeywordDelta ?? 0),
  pages: formatInt(group.pageCount ?? 0),
  clicks: formatInt(group.clicks),
  clicksDelta: group.deltaClicks ? formatTrendChange(group.deltaClicks) : "",
  impressions: formatInt(group.impressions),
  impressionsDelta: group.deltaImpressions
    ? formatTrendChange(group.deltaImpressions)
    : "",
  ctr: formatPct(group.ctr),
  position: formatOptionalPosition(group.position),
  to: localePath(
    `${projectKeywordGroupPath(projectId, group)}?${filterQueryString.value}`,
  ),
});

const topGroupRows = computed(() =>
  [...groups.value]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 8)
    .map(groupToRow),
);

const upGroupRows = computed(() =>
  [...groups.value]
    .filter((group) => (group.change ?? 0) > 0)
    .sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
    .slice(0, 8)
    .map(groupToRow),
);

const downGroupRows = computed(() =>
  [...groups.value]
    .filter((group) => (group.change ?? 0) < 0)
    .sort((a, b) => (a.change ?? 0) - (b.change ?? 0))
    .slice(0, 8)
    .map(groupToRow),
);

const activeGroupTrendRows = computed(() => {
  if (activeGroupTrendTab.value === "up") return upGroupRows.value;
  if (activeGroupTrendTab.value === "down") return downGroupRows.value;
  return topGroupRows.value;
});

const noGroupsText =
  'Noch keine Keyword-Gruppen. Lege im Tab „Gruppen" welche an.';

const groupTrendEmptyText = computed(() => {
  if (groups.value.length === 0) return noGroupsText;
  if (activeGroupTrendTab.value === "up") {
    return "Keine Gruppen im Aufwärtstrend.";
  }
  if (activeGroupTrendTab.value === "down") {
    return "Keine Gruppen im Abwärtstrend.";
  }
  return noGroupsText;
});

const trendTabClass = (active: boolean) => [
  "border-b-2 px-4 py-3 text-sm font-medium transition-colors",
  active
    ? "border-primary text-foreground"
    : "border-transparent text-muted-foreground hover:text-foreground",
];

const rowDestination = (row: Record<string, TableCellValue>) =>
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

  return formatDateRangeLabel(
    performanceFilters.value.startDate,
    performanceFilters.value.endDate,
  );
});

const performanceDateRange = computed(() => {
  return {
    start: performanceFilters.value.startDate,
    end: performanceFilters.value.endDate,
  };
});

watch(selectedPerformanceMetricProperty, (property) => {
  selectedPerformanceMetrics.value = normalizePerformanceMetrics(
    property?.value,
  );
});

watch(selectedPerformanceChartScaleProperty, (property) => {
  selectedPerformanceChartScale.value = normalizePersistedPerformanceChartScale(
    property?.value,
  );
});

watch(performanceTrendLineProperty, (property) => {
  performanceTrendLineEnabled.value = normalizePersistedTrendLine(
    property?.value,
  );
});

const persistSelectedPerformanceMetrics = async (
  metrics: readonly PerformanceChartMetric[],
) => {
  selectedPerformanceMetricsPending.value = true;
  try {
    const response = await userPropertyFetch<UserPropertyResponse>(
      selectedMetricsPropertyPath,
      {
        method: "PUT",
        body: { value: metrics },
      },
    );

    selectedPerformanceMetrics.value = normalizePerformanceMetrics(
      response.value,
    );
  } catch (error) {
    console.error("Failed to save performance metric selection", error);
  } finally {
    selectedPerformanceMetricsPending.value = false;
  }
};

const persistSelectedPerformanceChartScale = async (
  scale: PerformanceChartScale,
) => {
  selectedPerformanceChartScale.value = scale;
  try {
    const response = await userPropertyFetch<UserPropertyResponse>(
      selectedChartScalePropertyPath,
      {
        method: "PUT",
        body: { value: scale },
      },
    );

    selectedPerformanceChartScale.value =
      normalizePersistedPerformanceChartScale(response.value);
  } catch (error) {
    console.error("Failed to save performance chart scale", error);
  }
};

const persistPerformanceTrendLine = async (enabled: boolean) => {
  performanceTrendLineEnabled.value = enabled;
  try {
    const response = await userPropertyFetch<UserPropertyResponse>(
      trendLinePropertyPath,
      {
        method: "PUT",
        body: { value: enabled },
      },
    );

    performanceTrendLineEnabled.value = normalizePersistedTrendLine(
      response.value,
    );
  } catch (error) {
    console.error("Failed to save performance trend line preference", error);
  }
};

const toggleSelectedPerformanceMetric = (metric: PerformanceChartMetric) => {
  const nextMetrics = togglePerformanceMetric(
    selectedPerformanceMetrics.value,
    metric,
  );

  if (nextMetrics.join("|") === selectedPerformanceMetrics.value.join("|")) {
    return;
  }

  selectedPerformanceMetrics.value = nextMetrics;
  void persistSelectedPerformanceMetrics(nextMetrics);
};

const openDailyPerformanceDetails = (point: PerformanceTrendPoint) => {
  if (!point.date) return;

  const query = new URLSearchParams(route.query as Record<string, string>);
  query.set("drilldownDate", point.date);
  void navigateTo({
    path: `/project/${projectId}/daily-performance/${point.date}`,
    query: Object.fromEntries(query.entries()),
  });
};

const performanceMetricCards = computed(() => [
  {
    key: "clicks" as const,
    label: "Klicks",
    value: formatInt(performanceSummary.value.clicks),
    change: performanceSummary.value.clicksDelta,
    tone: metricChangeTone(performanceSummary.value.clicksDelta),
  },
  {
    key: "impressions" as const,
    label: "Impressionen",
    value: formatInt(performanceSummary.value.impressions),
    change: performanceSummary.value.impressionsDelta,
    tone: metricChangeTone(performanceSummary.value.impressionsDelta),
  },
  {
    key: "ctr" as const,
    label: "CTR",
    value: formatPct(performanceSummary.value.ctr),
    change: performanceSummary.value.ctrDelta,
    tone: metricChangeTone(performanceSummary.value.ctrDelta),
  },
  {
    key: "position" as const,
    label: "Ø Position",
    value: formatPosition(performanceSummary.value.position),
    change: performanceSummary.value.positionDelta,
    tone: metricChangeTone(performanceSummary.value.positionDelta, {
      lowerIsBetter: true,
    }),
  },
]);

const rankingMetricCards = computed(() => {
  const data = overview.value;

  return [
    {
      key: "keywordsTop1" as const,
      label: "Keywords Top 1",
      value: formatInt(data?.keywordsTop1Total ?? 0),
      change: data?.keywordsTop1Delta ?? 0,
    },
    {
      key: "keywordsTop3" as const,
      label: "Keywords Top 3",
      value: formatInt(data?.keywordsTop3Total ?? 0),
      change: data?.keywordsTop3Delta ?? 0,
    },
    {
      key: "keywordsTop10" as const,
      label: "Keywords Top 10",
      value: formatInt(data?.keywordsTop10Total ?? 0),
      change: data?.keywordsTop10Delta ?? 0,
    },
    {
      key: "pagesTop10" as const,
      label: "Seiten Top 10",
      value: formatInt(data?.pagesTop10Total ?? 0),
      change: data?.pagesTop10Delta ?? 0,
    },
    {
      key: "newKeywords" as const,
      label: "Neue Keywords",
      value: formatInt(data?.newKeywordsTotal ?? 0),
      change: data?.newKeywordsDelta ?? 0,
    },
    {
      key: "newPages" as const,
      label: "Neue Seiten",
      value: formatInt(data?.newPagesTotal ?? 0),
      change: data?.newPagesDelta ?? 0,
    },
  ];
});

const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;

const isPerformanceMetricSelected = (metric: PerformanceChartMetric) =>
  selectedPerformanceMetrics.value.includes(metric);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Performance">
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
          label="Land"
          :model-value="performanceFilters.country"
          :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
          @update:model-value="updatePerformanceFilters({ country: $event })"
        />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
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
        class="grid grid-cols-4 gap-px overflow-hidden rounded-md border border-border bg-border"
      >
        <AppMetricCard
          v-for="card in performanceMetricCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
          :change="card.change"
          :tone="card.tone"
          selectable
          :selected="isPerformanceMetricSelected(card.key)"
          :accent-color="metricColor(card.key)"
          :aria-busy="selectedPerformanceMetricsPending"
          @toggle="toggleSelectedPerformanceMetric(card.key)"
        />
      </div>

      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3 lg:grid-cols-6"
      >
        <AppMetricCard
          v-for="card in rankingMetricCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
          :change="card.change"
          selectable
          :selected="isPerformanceMetricSelected(card.key)"
          :accent-color="metricColor(card.key)"
          :aria-busy="selectedPerformanceMetricsPending"
          @toggle="toggleSelectedPerformanceMetric(card.key)"
        />
      </div>

      <AppPrototypeTrendChart
        ref="performanceChartRef"
        :trend="overview?.trend ?? []"
        :date-range="performanceDateRange"
        :date-range-label="trendDateRangeLabel"
        :model-value="selectedPerformanceChartScale"
        :show-trend-line="performanceTrendLineEnabled"
        :selected-metrics="selectedPerformanceMetrics"
        :annotation-endpoint="`/api/projects/${encodeURIComponent(projectId)}/annotations`"
        :annotation-context="{
          keywords: topQueries.map((query) => query.query),
          pages: topPages.map((page) => page.url),
        }"
        @select-point="openDailyPerformanceDetails"
        @update:model-value="persistSelectedPerformanceChartScale"
        @update:show-trend-line="persistPerformanceTrendLine"
      />

      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Suchanfragen mit Trend</h2>
            <NuxtLink
              :to="
                performancePath(`/project/${projectId}/search-console/queries`)
              "
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Mehr anzeigen
            </NuxtLink>
          </div>
          <div class="flex border-b border-border px-2">
            <button
              v-for="tab in trendTabs"
              :key="`query-${tab.key}`"
              type="button"
              :class="trendTabClass(activeQueryTrendTab === tab.key)"
              @click="activeQueryTrendTab = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>
          <AppPrototypeDataTable
            :columns="queryTrendColumns"
            :rows="activeQueryTrendRows"
            :empty-text="queryTrendEmptyText"
            :row-to="rowDestination"
          />
          <div
            v-if="anonymizedQueryClicks > 0"
            class="border-t border-border px-4 py-3 text-xs text-muted-foreground"
          >
            {{ anonymizedQueryClickText }}
          </div>
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Seiten mit Trend</h2>
            <NuxtLink
              :to="performancePath(`/project/${projectId}/onpage/pages`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Mehr anzeigen
            </NuxtLink>
          </div>
          <div class="flex border-b border-border px-2">
            <button
              v-for="tab in trendTabs"
              :key="`page-${tab.key}`"
              type="button"
              :class="trendTabClass(activePageTrendTab === tab.key)"
              @click="activePageTrendTab = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>
          <AppPrototypeDataTable
            :columns="pageTrendColumns"
            :rows="activePageTrendRows"
            :empty-text="pageTrendEmptyText"
            :row-to="rowDestination"
          />
          <div
            v-if="unattributedPageClicks > 0"
            class="border-t border-border px-4 py-3 text-xs text-muted-foreground"
          >
            {{ unattributedPageClickText }}
          </div>
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <div
          class="flex items-center justify-between border-b border-border px-4 py-3"
        >
          <h2 class="text-sm font-semibold">Keyword-Gruppen mit Trend</h2>
          <NuxtLink
            :to="performancePath(`/project/${projectId}/search-console/groups`)"
            class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
          >
            Mehr anzeigen
          </NuxtLink>
        </div>
        <div class="flex border-b border-border px-2">
          <button
            v-for="tab in trendTabs"
            :key="`group-${tab.key}`"
            type="button"
            :class="trendTabClass(activeGroupTrendTab === tab.key)"
            @click="activeGroupTrendTab = tab.key"
          >
            {{ tab.label }}
          </button>
        </div>
        <AppPrototypeDataTable
          :columns="groupTrendColumns"
          :rows="activeGroupTrendRows"
          :empty-text="groupTrendEmptyText"
          :row-to="rowDestination"
        >
          <template #cell-clicks="{ row }">
            <div class="flex flex-col items-end leading-tight">
              <span>{{ row.clicks }}</span>
              <span
                v-if="row.clicksDelta"
                class="text-[11px] text-muted-foreground"
              >
                {{ row.clicksDelta }}
              </span>
            </div>
          </template>
          <template #cell-impressions="{ row }">
            <div class="flex flex-col items-end leading-tight">
              <span>{{ row.impressions }}</span>
              <span
                v-if="row.impressionsDelta"
                class="text-[11px] text-muted-foreground"
              >
                {{ row.impressionsDelta }}
              </span>
            </div>
          </template>
        </AppPrototypeDataTable>
      </div>
    </section>
  </div>
</template>
