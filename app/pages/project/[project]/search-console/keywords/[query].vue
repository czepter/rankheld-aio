<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import type { ProjectPageListItem } from "~/composables/useProjectData";
import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";
import {
  displayProjectRelativeUrl,
  displayUrl,
  formatInt,
  formatOptionalPosition,
  formatPct,
  metricChangeTone,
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
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";
import { projectPagePath } from "~/utils/project-page-paths";
import { getRelatedProjectQueries } from "~/utils/project-related-queries";
import {
  targetStatusClass,
  targetStatusSummary,
} from "~/utils/project-keyword-target-pages";
import {
  getPerformanceMetricDefinition,
  normalizePerformanceMetrics,
  PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  togglePerformanceMetric,
  type PerformanceChartMetric,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const keywordQueryId = route.params.query as string;
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const normalizedFilterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);
const queryListFilterQuery = computed(() =>
  new URLSearchParams({
    country: performanceFilters.value.country,
    startDate: performanceFilters.value.startDate,
    endDate: performanceFilters.value.endDate,
    compare: performanceFilters.value.compare,
  }).toString(),
);
const queryListDataKey = computed(
  () =>
    `project-data:${projectId}:queries${queryListFilterQuery.value ? `?${queryListFilterQuery.value}` : ""}`,
);

const { project, queries } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);

type QueryDetailData = {
  query: string | null;
  keywordQuery: {
    id: string;
    firstSeenDate: string | null;
    lastSeenDate: string | null;
    targetPage: {
      id: string | null;
      url: string;
    } | null;
  } | null;
  targetStatus: KeywordTargetStatus;
  /**
   * Always "all". `gsc_daily_query_page` has no country column and GSC's
   * query x page x country cross-section is never synced, so the ranked-pages
   * table below covers every country no matter what the country filter says.
   * The filter DOES narrow the trend chart, so without saying this the screen
   * shows two numbers that describe different data and look like one view.
   */
  pageAttributionCountryScope: "all";
  requestedCountry: string;
  pages: ProjectPageListItem[];
  historicalPages: Array<ProjectPageListItem & { lastDate: string }>;
  trend: PerformanceTrendPoint[];
  deltas: {
    clicks: number | null;
    impressions: number | null;
    ctr: number;
    position: number;
  };
  coverage: {
    pageCount: number;
    pageCountDelta: number;
    bestPosition: number | null;
    bestPositionDelta: number;
    top3Count: number;
    top3CountDelta: number;
    top10Count: number;
    top10CountDelta: number;
  };
  bestPage: ProjectPageListItem | null;
  lastDate: string | null;
};

const emptyQueryDetail = (): QueryDetailData => ({
  query: null,
  keywordQuery: null,
  targetStatus: "unset",
  pageAttributionCountryScope: "all",
  requestedCountry: "all",
  pages: [],
  historicalPages: [],
  trend: [],
  deltas: {
    clicks: null,
    impressions: null,
    ctr: 0,
    position: 0,
  },
  coverage: {
    pageCount: 0,
    pageCountDelta: 0,
    bestPosition: null,
    bestPositionDelta: 0,
    top3Count: 0,
    top3CountDelta: 0,
    top10Count: 0,
    top10CountDelta: 0,
  },
  bestPage: null,
  lastDate: null,
});

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

type UserPropertyResponse = {
  key: string;
  value: unknown;
};
type UserPropertyFetchOptions = {
  body?: unknown;
  headers?: HeadersInit;
  method?: string;
};

const userPropertyFetch = $fetch as <T>(
  url: string,
  options?: UserPropertyFetchOptions,
) => Promise<T>;
const selectedMetricsPropertyPath = `/api/user/properties/${encodeURIComponent(
  PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
)}`;
const { data: selectedQueryDetailMetricProperty } =
  await useAsyncData<UserPropertyResponse>(
    `user-property:${PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY}`,
    () =>
      userPropertyFetch<UserPropertyResponse>(
        selectedMetricsPropertyPath,
        fetchOptions,
      ),
    {
      default: () => ({
        key: PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
        value: null,
      }),
    },
  );
const selectedQueryDetailMetrics = ref<PerformanceChartMetric[]>(
  normalizePerformanceMetrics(selectedQueryDetailMetricProperty.value?.value),
);
const selectedQueryDetailMetricsPending = ref(false);
const lastSavedQueryDetailMetrics = ref<PerformanceChartMetric[]>([
  ...selectedQueryDetailMetrics.value,
]);
let queuedQueryDetailMetrics: PerformanceChartMetric[] | null = null;
let persistSelectedQueryDetailMetricsPromise: Promise<void> | null = null;

const { data: targetPickerPages } = await useAsyncData(
  `project-target-picker-pages:${projectId}`,
  () =>
    $fetch<{ pages: ProjectPageListItem[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages?mode=all`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] }) },
);

const { data: queryDetail, refresh: refreshQueryDetail } = await useAsyncData(
  `project-query-detail:${projectId}:${keywordQueryId}`,
  () =>
    $fetch<QueryDetailData>(
      `/api/projects/${encodeURIComponent(projectId)}/queries/${encodeURIComponent(keywordQueryId)}?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: emptyQueryDetail, watch: [filterQueryString] },
);

const keyword = computed(
  () => queries.value.find((q) => q.id === keywordQueryId) ?? null,
);

const queryText = computed(
  () => keyword.value?.query ?? queryDetail.value.query ?? keywordQueryId,
);

useHead({ title: () => queryText.value });

const title = computed(() =>
  keyword.value ? `"${keyword.value.query}"` : `"${queryText.value}"`,
);

const crumbs = computed(() => [
  {
    label: "Performance",
    to: localePath(`/project/${projectId}?${filterQueryString.value}`),
  },
  {
    label: "Suchanfragen",
    to: localePath(
      `/project/${projectId}/search-console/queries?${filterQueryString.value}`,
    ),
  },
  { label: queryText.value },
]);

const backPath = computed(() =>
  localePath(
    `/project/${projectId}/search-console/queries?${filterQueryString.value}`,
  ),
);

const rankedPages = computed(() => queryDetail.value.pages);
const historicalPages = computed(() => queryDetail.value.historicalPages);

const relatedQueries = computed(() =>
  getRelatedProjectQueries(keyword.value, queries.value),
);

const canEditTargetPage = computed(
  () => !!keyword.value && !keyword.value.isSynthetic,
);

const targetPageDialogOpen = ref(false);
const targetPageSearch = ref("");
const targetPageSaving = ref(false);
const targetPageError = ref<string | null>(null);
const targetPageRowActionPending = ref<string | null>(null);

type TargetPageDisplayRow = ProjectPageListItem & {
  displayTitle: string;
  displayUrl: string;
  searchText: string;
};

const projectDomain = computed(() => project.value?.domain ?? null);

const normalizeTargetPageUrl = (url: string) => url.trim().replace(/\/+$/, "");

const toTargetPageDisplayRow = (
  page: ProjectPageListItem,
): TargetPageDisplayRow => {
  const shortenedUrl = displayProjectRelativeUrl(page.url, projectDomain.value);
  const title = page.title?.trim() || "Ohne Titel";

  return {
    ...page,
    displayTitle: title,
    displayUrl: shortenedUrl,
    searchText:
      `${title} ${shortenedUrl} ${displayUrl(page.url)}`.toLowerCase(),
  };
};

const targetPageDisplayRows = computed(() => {
  const searchTerm = targetPageSearch.value.trim().toLowerCase();
  const rows = targetPickerPages.value.pages.map(toTargetPageDisplayRow);

  if (!searchTerm) return rows;

  return rows.filter((page) => page.searchText.includes(searchTerm));
});

const isCurrentTargetPage = (page: ProjectPageListItem) => {
  const targetPage = queryDetail.value.keywordQuery?.targetPage;
  if (!targetPage) return false;
  if (targetPage.id && targetPage.id === page.id) return true;

  return (
    normalizeTargetPageUrl(targetPage.url) === normalizeTargetPageUrl(page.url)
  );
};

const isTargetRankingRow = (page: ProjectPageListItem) =>
  isCurrentTargetPage(page);

const targetPageRanks = computed(() =>
  rankedPages.value.some((page) => isTargetRankingRow(page)),
);

const targetPageSummary = computed(() =>
  targetStatusSummary(queryDetail.value.targetStatus, targetPageRanks.value),
);

function openTargetPageDialog() {
  if (!canEditTargetPage.value) return;

  targetPageSearch.value = "";
  targetPageError.value = null;
  targetPageDialogOpen.value = true;
}

async function saveTargetPage(pageId: string) {
  targetPageSaving.value = true;
  targetPageError.value = null;

  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/queries/${encodeURIComponent(keywordQueryId)}/target-page?${filterQueryString.value}`,
      {
        method: "PATCH",
        body: { targetPageCuid: pageId },
      },
    );
    await refreshNuxtData(queryListDataKey.value);
    await refreshQueryDetail();
    targetPageDialogOpen.value = false;
  } catch {
    targetPageError.value = "Zielseite konnte nicht aktualisiert werden.";
  } finally {
    targetPageSaving.value = false;
  }
}

async function removeTargetPage() {
  targetPageRowActionPending.value = "__remove__";
  targetPageError.value = null;

  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/queries/${encodeURIComponent(keywordQueryId)}/target-page`,
      {
        method: "DELETE",
      },
    );
    await refreshNuxtData(queryListDataKey.value);
    await refreshQueryDetail();
  } catch {
    targetPageError.value = "Zielseite konnte nicht aktualisiert werden.";
  } finally {
    targetPageRowActionPending.value = null;
  }
}

async function setTargetPageFromRankingRow(pageRow: ProjectPageListItem) {
  targetPageRowActionPending.value = pageRow.id;
  targetPageError.value = null;

  try {
    await saveTargetPage(pageRow.id);
  } finally {
    targetPageRowActionPending.value = null;
  }
}

const pageCoverage = computed(() => ({
  pages: formatInt(queryDetail.value.coverage.pageCount),
  pagesDelta: queryDetail.value.coverage.pageCountDelta,
  bestPosition:
    queryDetail.value.coverage.bestPosition === null
      ? "—"
      : formatOptionalPosition(queryDetail.value.coverage.bestPosition),
  bestPositionDelta: queryDetail.value.coverage.bestPositionDelta,
  top3: formatInt(queryDetail.value.coverage.top3Count),
  top3Delta: queryDetail.value.coverage.top3CountDelta,
  top10: formatInt(queryDetail.value.coverage.top10Count),
  top10Delta: queryDetail.value.coverage.top10CountDelta,
}));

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

const signedDeltaFormatter = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const formatSignedDelta = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value)
    ? `${value >= 0 ? "+" : ""}${signedDeltaFormatter.format(value)}`
    : undefined;

const formatSignedPercentDelta = (value: number | null | undefined) => {
  const formatted = formatSignedDelta(value);

  return formatted ? `${formatted} %` : undefined;
};

const formatSignedPointDelta = (value: number | null | undefined) => {
  const formatted = formatSignedDelta(value);

  return formatted ? `${formatted} pp` : undefined;
};

const nullableDelta = (value: number | null | undefined) =>
  value === null ? undefined : value;

type QueryMetricCard = {
  key: PerformanceChartMetric;
  label: string;
  value: string;
  change?: string | number;
  tone?: "default" | "success" | "danger" | "warning";
};

const queryPerformanceTrend = computed<PerformanceTrendPoint[]>(() =>
  queryDetail.value.trend.map((point) => ({
    ...point,
    ctr:
      typeof point.ctr === "number"
        ? point.ctr
        : typeof point.impressions === "number" && point.impressions > 0
          ? (point.clicks ?? 0) / point.impressions
          : undefined,
  })),
);

const queryMetricCards = computed<QueryMetricCard[]>(() => [
  {
    key: "clicks",
    label: "Klicks",
    value: formatInt(keyword.value?.clicks ?? 0),
    change: formatSignedPercentDelta(queryDetail.value.deltas.clicks),
    tone: metricChangeTone(nullableDelta(queryDetail.value.deltas.clicks)),
  },
  {
    key: "impressions",
    label: "Impressions",
    value: formatInt(keyword.value?.impressions ?? 0),
    change: formatSignedPercentDelta(queryDetail.value.deltas.impressions),
    tone: metricChangeTone(nullableDelta(queryDetail.value.deltas.impressions)),
  },
  {
    key: "ctr",
    label: "CTR",
    value: formatPct(keyword.value?.ctr ?? 0),
    change: formatSignedPointDelta(queryDetail.value.deltas.ctr),
    tone: metricChangeTone(queryDetail.value.deltas.ctr),
  },
  {
    key: "position",
    label: "Position",
    value: formatOptionalPosition(keyword.value?.position),
    change: formatSignedDelta(queryDetail.value.deltas.position),
    tone: metricChangeTone(queryDetail.value.deltas.position, {
      lowerIsBetter: true,
    }),
  },
]);

watch(selectedQueryDetailMetricProperty, (property) => {
  const normalizedMetrics = normalizePerformanceMetrics(property?.value);
  selectedQueryDetailMetrics.value = normalizedMetrics;
  lastSavedQueryDetailMetrics.value = [...normalizedMetrics];
});

const persistSelectedQueryDetailMetrics = async (
  metrics: readonly PerformanceChartMetric[],
) => {
  queuedQueryDetailMetrics = [...metrics];

  if (persistSelectedQueryDetailMetricsPromise) {
    return persistSelectedQueryDetailMetricsPromise;
  }

  persistSelectedQueryDetailMetricsPromise = (async () => {
    selectedQueryDetailMetricsPending.value = true;
    try {
      while (queuedQueryDetailMetrics) {
        const nextMetrics = queuedQueryDetailMetrics;
        queuedQueryDetailMetrics = null;

        try {
          const response = await userPropertyFetch<UserPropertyResponse>(
            selectedMetricsPropertyPath,
            {
              method: "PUT",
              body: { value: nextMetrics },
            },
          );

          const normalizedMetrics = normalizePerformanceMetrics(response.value);
          selectedQueryDetailMetrics.value = normalizedMetrics;
          lastSavedQueryDetailMetrics.value = [...normalizedMetrics];
        } catch (error) {
          console.error("Failed to save query detail metric selection", error);

          if (!queuedQueryDetailMetrics) {
            selectedQueryDetailMetrics.value = [
              ...lastSavedQueryDetailMetrics.value,
            ];
          }
        }
      }
    } finally {
      selectedQueryDetailMetricsPending.value = false;
      persistSelectedQueryDetailMetricsPromise = null;
    }
  })();

  return persistSelectedQueryDetailMetricsPromise;
};

const toggleSelectedQueryDetailMetric = (metric: PerformanceChartMetric) => {
  const nextMetrics = togglePerformanceMetric(
    selectedQueryDetailMetrics.value,
    metric,
  );

  if (nextMetrics.join("|") === selectedQueryDetailMetrics.value.join("|")) {
    return;
  }

  selectedQueryDetailMetrics.value = nextMetrics;
  void persistSelectedQueryDetailMetrics(nextMetrics);
};

const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;

const isQueryDetailMetricSelected = (metric: PerformanceChartMetric) =>
  selectedQueryDetailMetrics.value.includes(metric);

const queryCoverageMetricCards = computed(() => [
  {
    key: "pages",
    label: "Seiten",
    value: pageCoverage.value.pages,
    change: pageCoverage.value.pagesDelta,
    tone: metricChangeTone(pageCoverage.value.pagesDelta),
  },
  {
    key: "bestPosition",
    label: "Beste Pos.",
    value: pageCoverage.value.bestPosition,
    change: formatSignedDelta(pageCoverage.value.bestPositionDelta),
    tone: metricChangeTone(pageCoverage.value.bestPositionDelta, {
      lowerIsBetter: true,
    }),
  },
  {
    key: "top3",
    label: "Top 3 Seiten",
    value: pageCoverage.value.top3,
    change: pageCoverage.value.top3Delta,
    tone: metricChangeTone(pageCoverage.value.top3Delta),
  },
  {
    key: "top10",
    label: "Top 10 Seiten",
    value: pageCoverage.value.top10,
    change: pageCoverage.value.top10Delta,
    tone: metricChangeTone(pageCoverage.value.top10Delta),
  },
]);

const rankedPageRows = computed(() => rankedPages.value);

// True when the user has narrowed to one country but the ranked-pages table
// cannot be narrowed with it (see QueryDetailData.pageAttributionCountryScope).
const pageAttributionIgnoresCountry = computed(
  () =>
    queryDetail.value.requestedCountry !== "all" &&
    queryDetail.value.pageAttributionCountryScope === "all",
);

const historicalPageRows = computed(() =>
  historicalPages.value.map((pageRow) => ({
    page: displayUrl(pageRow.url),
    clicks: formatInt(pageRow.clicks),
    impressions: formatInt(pageRow.impressions),
    ctr: formatPct(pageRow.ctr),
    position: formatOptionalPosition(pageRow.position),
    lastSeen: formatOptionalDate(pageRow.lastDate),
    to: pagePath(pageRow),
  })),
);

const historicalColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressions", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
  { key: "lastSeen", label: "Zuletzt", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const pagePath = (page: ProjectPageListItem) =>
  localePath(`${projectPagePath(projectId, page)}?${filterQueryString.value}`);

const keywordPath = (query: ProjectKeywordQueryPathRow) =>
  localePath(
    `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
  );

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
  const trend = queryDetail.value.trend;

  if (trend.length > 0) {
    return formatDateRangeLabel(trend[0]!.date, trend[trend.length - 1]!.date);
  }

  return formatDateRangeLabel(
    performanceFilters.value.startDate,
    performanceFilters.value.endDate,
  );
});

const performanceDateRange = computed(() => ({
  start: performanceFilters.value.startDate,
  end: performanceFilters.value.endDate,
}));

function formatOptionalDate(value: string | null) {
  if (!value) return "Nicht verfügbar";

  const date = new Date(`${value}T00:00:00.000Z`);

  return Number.isNaN(date.getTime())
    ? "Nicht verfügbar"
    : dateLabelFormatter.format(date);
}
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="title" :crumbs="crumbs">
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
      <div class="flex items-center justify-between gap-3">
        <NuxtLink
          :to="backPath"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          <Icon name="lucide:arrow-left" class="size-3.5" aria-hidden="true" />
          Zurück
        </NuxtLink>
        <span class="text-xs text-muted-foreground">
          Zeitraum: {{ trendDateRangeLabel }}
        </span>
      </div>

      <template v-if="keyword">
        <div
          class="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2 xl:grid-cols-4"
        >
          <AppMetricCard
            v-for="card in queryMetricCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
            selectable
            :selected="isQueryDetailMetricSelected(card.key)"
            :accent-color="metricColor(card.key)"
            :aria-busy="selectedQueryDetailMetricsPending"
            @toggle="toggleSelectedQueryDetailMetric(card.key)"
          />
          <AppMetricCard
            v-for="card in queryCoverageMetricCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
          />
        </div>

        <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div class="space-y-4">
            <AppPrototypeTrendChart
              v-if="queryPerformanceTrend.length > 0"
              :trend="queryPerformanceTrend"
              :date-range="performanceDateRange"
              :date-range-label="trendDateRangeLabel"
              :selected-metrics="selectedQueryDetailMetrics"
              :annotation-endpoint="`/api/projects/${encodeURIComponent(projectId)}/annotations`"
              :annotation-filter="{ keyword: queryText }"
              :annotation-context="{
                keywords: [queryText],
                pages: rankedPages.map((page) => page.url),
              }"
              :annotation-default-links="{
                keywords: [queryText],
              }"
            />

            <div v-else class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">
                  Klicks — {{ trendDateRangeLabel }}
                </h2>
                <span class="text-xs text-muted-foreground">Websuche</span>
              </div>
              <div class="p-6 text-sm text-muted-foreground">
                Keine query-spezifischen Verlaufsdaten verfügbar.
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">
                  Seiten, die für diese Suchanfrage ranken
                </h2>
                <div class="flex items-center gap-2">
                  <span
                    v-if="pageAttributionIgnoresCountry"
                    class="inline-flex rounded-sm border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400"
                    title="Google Search Console liefert keine Aufschlüsselung nach Suchanfrage, Seite und Land zugleich. Diese Tabelle umfasst daher alle Länder, während der Verlauf oben gefiltert ist."
                  >
                    Alle Länder
                  </span>
                  <span
                    class="inline-flex rounded-sm border px-2 py-0.5 text-xs font-medium"
                    :class="targetStatusClass(queryDetail.targetStatus)"
                  >
                    {{ targetPageSummary }}
                  </span>
                  <span class="text-xs text-muted-foreground">
                    {{ formatInt(rankedPages.length) }} Seiten
                  </span>
                </div>
              </div>
              <div class="overflow-x-auto">
                <table class="w-full text-sm">
                  <thead>
                    <tr
                      class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
                    >
                      <th class="px-4 py-2 text-left font-medium">Seite</th>
                      <th class="px-4 py-2 text-right font-medium">Klicks</th>
                      <th class="px-4 py-2 text-right font-medium">
                        Impressions
                      </th>
                      <th class="px-4 py-2 text-right font-medium">CTR</th>
                      <th class="px-4 py-2 text-right font-medium">Pos.</th>
                      <th class="w-10 px-2 py-2">
                        <span class="sr-only">Aktionen</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="pageRow in rankedPageRows"
                      :key="`${pageRow.url}:${pageRow.position}`"
                      class="border-b border-border last:border-0 hover:bg-secondary/40"
                    >
                      <td class="px-4 py-2 text-[13px]">
                        <NuxtLink
                          :to="pagePath(pageRow)"
                          class="inline-flex max-w-[360px] items-center gap-2 text-primary/90 hover:underline"
                        >
                          <span class="truncate">
                            {{ displayUrl(pageRow.url) }}
                          </span>
                          <span
                            v-if="isTargetRankingRow(pageRow)"
                            class="shrink-0 rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-foreground"
                            >Zielseite</span
                          >
                        </NuxtLink>
                      </td>
                      <td
                        class="whitespace-nowrap px-4 py-2 text-right text-[13px]"
                      >
                        {{ formatInt(pageRow.clicks) }}
                      </td>
                      <td
                        class="whitespace-nowrap px-4 py-2 text-right text-[13px]"
                      >
                        {{ formatInt(pageRow.impressions) }}
                      </td>
                      <td
                        class="whitespace-nowrap px-4 py-2 text-right text-[13px]"
                      >
                        {{ formatPct(pageRow.ctr) }}
                      </td>
                      <td
                        class="whitespace-nowrap px-4 py-2 text-right text-[13px]"
                      >
                        {{ formatOptionalPosition(pageRow.position) }}
                      </td>
                      <td class="px-2 py-2 text-right">
                        <DropdownMenu v-if="canEditTargetPage">
                          <DropdownMenuTrigger as-child>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              class="size-8"
                              :aria-label="`Zielseiten-Aktionen für ${displayUrl(pageRow.url)}`"
                            >
                              <Icon
                                name="lucide:ellipsis"
                                class="size-4"
                                aria-hidden="true"
                              />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" class="min-w-44">
                            <DropdownMenuItem
                              v-if="isTargetRankingRow(pageRow)"
                              :disabled="
                                targetPageRowActionPending === '__remove__'
                              "
                              class="text-danger focus:text-danger"
                              @click="removeTargetPage"
                            >
                              Zielseite entfernen
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              v-else
                              :disabled="
                                targetPageRowActionPending === pageRow.id
                              "
                              @click="setTargetPageFromRankingRow(pageRow)"
                            >
                              Als Zielseite setzen
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                    <tr
                      v-if="rankedPageRows.length === 0"
                      class="border-b border-border last:border-0"
                    >
                      <td
                        colspan="6"
                        class="px-4 py-6 text-center text-sm text-muted-foreground"
                      >
                        Keine query-spezifischen Seitendaten verfügbar.
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">
                  Seiten, die früher für diese Suchanfrage rankten
                </h2>
                <span class="text-xs text-muted-foreground">
                  {{ formatInt(historicalPages.length) }} Seiten
                </span>
              </div>
              <div class="overflow-x-auto">
                <AppPrototypeDataTable
                  :columns="historicalColumns"
                  :rows="historicalPageRows"
                  :row-to="rowDestination"
                  empty-text="Keine früher rankenden Seiten verfügbar."
                />
              </div>
            </div>
          </div>

          <aside class="space-y-4">
            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Suchanfragen-Info</h2>
                <span
                  class="inline-flex rounded-sm border border-[rgba(74,222,128,0.25)] bg-[rgba(74,222,128,0.1)] px-2 py-0.5 text-xs font-medium text-success"
                >
                  Daten vorhanden
                </span>
              </div>
              <dl class="divide-y divide-border px-4 text-xs">
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Suchanfrage</dt>
                  <dd class="max-w-[180px] truncate font-mono">
                    {{ keyword.query }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Ziel-Seite</dt>
                  <dd class="flex max-w-[190px] flex-col items-end gap-1">
                    <span
                      class="max-w-full truncate font-mono"
                      :title="queryDetail.keywordQuery?.targetPage?.url"
                    >
                      {{
                        queryDetail.keywordQuery?.targetPage
                          ? displayProjectRelativeUrl(
                              queryDetail.keywordQuery.targetPage.url,
                              projectDomain,
                            )
                          : "Nicht verfügbar"
                      }}
                    </span>
                    <Button
                      v-if="canEditTargetPage"
                      type="button"
                      variant="outline"
                      size="sm"
                      class="h-7 px-2 text-xs"
                      @click="openTargetPageDialog"
                    >
                      {{
                        queryDetail.keywordQuery?.targetPage
                          ? "Ändern"
                          : "Zielseite festlegen"
                      }}
                    </Button>
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Erste Daten</dt>
                  <dd class="tabular-nums">
                    {{
                      formatOptionalDate(
                        queryDetail.keywordQuery?.firstSeenDate ?? null,
                      )
                    }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Letzte Daten</dt>
                  <dd class="tabular-nums">
                    {{
                      formatOptionalDate(
                        queryDetail.keywordQuery?.lastSeenDate ??
                          queryDetail.lastDate,
                      )
                    }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-3">
                  <dt class="text-muted-foreground">Beste Seite</dt>
                  <dd
                    class="max-w-[180px] truncate font-mono"
                    :title="queryDetail.bestPage?.url"
                  >
                    {{
                      queryDetail.bestPage
                        ? displayUrl(queryDetail.bestPage.url)
                        : "Nicht verfügbar"
                    }}
                  </dd>
                </div>
              </dl>
            </div>

            <div class="prototype-card overflow-hidden">
              <div class="border-b border-border px-4 py-3">
                <h2 class="text-sm font-semibold">Verwandte Anfragen</h2>
              </div>
              <div class="divide-y divide-border">
                <NuxtLink
                  v-for="queryRow in relatedQueries"
                  :key="queryRow.query"
                  :to="keywordPath(queryRow)"
                  class="flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-secondary/40"
                >
                  <span class="truncate font-mono text-foreground">
                    {{ queryRow.query }}
                  </span>
                  <span class="shrink-0 font-mono text-muted-foreground">
                    Pos. {{ formatOptionalPosition(queryRow.position) }}
                  </span>
                </NuxtLink>
                <p
                  v-if="relatedQueries.length === 0"
                  class="px-4 py-6 text-sm text-muted-foreground"
                >
                  Keine verwandten Anfragen verfügbar.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <div v-else class="prototype-card p-6">
        <div class="max-w-xl">
          <h2 class="text-base font-semibold">Suchanfrage nicht gefunden</h2>
          <p class="mt-2 text-sm text-muted-foreground">
            Für "{{ queryText }}" liegen in diesem Projekt aktuell keine
            Performance-Daten vor.
          </p>
          <NuxtLink
            :to="backPath"
            class="mt-4 inline-flex text-sm font-medium text-primary"
          >
            Zurück zu Suchanfragen
          </NuxtLink>
        </div>
      </div>

      <div
        v-if="targetPageDialogOpen"
        class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
        @click.self="targetPageDialogOpen = false"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="target-page-dialog-title"
          class="prototype-card w-full max-w-2xl overflow-hidden"
        >
          <div
            class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
          >
            <h2 id="target-page-dialog-title" class="text-sm font-semibold">
              Zielseite festlegen
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              class="size-8"
              @click="targetPageDialogOpen = false"
            >
              <Icon name="lucide:x" class="size-4" aria-hidden="true" />
              <span class="sr-only">Schließen</span>
            </Button>
          </div>

          <div class="space-y-3 p-4">
            <div class="relative">
              <label for="target-page-search" class="sr-only">
                Zielseite suchen
              </label>
              <Icon
                name="lucide:search"
                class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                id="target-page-search"
                v-model="targetPageSearch"
                type="search"
                placeholder="Zielseite suchen"
                class="h-9 w-full rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
              />
            </div>

            <p v-if="targetPageError" class="text-sm text-danger">
              {{ targetPageError }}
            </p>

            <div
              class="max-h-[420px] divide-y divide-border overflow-y-auto rounded-md border border-border"
            >
              <button
                v-for="page in targetPageDisplayRows"
                :key="page.id"
                type="button"
                class="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-secondary/50 disabled:cursor-wait disabled:opacity-70"
                :disabled="targetPageSaving"
                @click="saveTargetPage(page.id)"
              >
                <span class="min-w-0">
                  <span class="block truncate font-medium">
                    {{ page.displayTitle }}
                  </span>
                  <span
                    class="mt-0.5 block truncate font-mono text-xs text-muted-foreground"
                    :title="page.url"
                  >
                    {{ page.displayUrl }}
                  </span>
                </span>
                <span
                  v-if="isCurrentTargetPage(page)"
                  class="shrink-0 rounded-sm border border-border bg-secondary px-2 py-0.5 text-xs text-muted-foreground"
                >
                  Aktuell
                </span>
              </button>
              <p
                v-if="targetPageDisplayRows.length === 0"
                class="px-3 py-6 text-sm text-muted-foreground"
              >
                Keine Seiten gefunden.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
