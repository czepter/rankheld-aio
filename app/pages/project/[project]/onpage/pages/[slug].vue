<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import type { QueryRow } from "~/composables/useProjectData";
import {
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
import {
  getPerformanceMetricDefinition,
  normalizePerformanceMetrics,
  PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  summarizePerformanceTrendMetrics,
  togglePerformanceMetric,
  type PerformanceChartMetric,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";
import { buildPageStatusTimeline } from "~/utils/project-page-status";

type NullableNumber = number | null;

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const pageCuid = route.params.slug as string;
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

useHead({
  link: [
    {
      rel: "canonical",
      href: computed(() => {
        const baseUrl =
          process.env.BETTER_AUTH_URL ||
          (typeof window !== "undefined" ? window.location.origin : "");
        const path = `/project/${encodeURIComponent(projectId)}/onpage/pages/${encodeURIComponent(pageCuid)}`;
        return `${baseUrl}${path}`;
      }).value,
    },
  ],
});
const normalizedFilterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const { pages } = await useProjectData(projectId, normalizedFilterQuery);

type PageDetailData = {
  page: {
    id: string;
    url: string;
    firstFoundAt: string | null;
    discoveredVia: string | null;
    statusCode: number | null;
    redirectChain: string[];
    finalUrl: string | null;
    canonicalUrl: string | null;
    metaRobots: string | null;
    robotsBlocked: boolean | null;
    lastStatusCheckAt: string | null;
    statusHistory: Array<{
      checkedAt: string;
      statusCode: number | null;
      redirectChain: string[];
      finalUrl: string | null;
      canonicalUrl: string | null;
      metaRobots: string | null;
      robotsBlocked: boolean | null;
      errorMessage: string | null;
    }>;
  } | null;
  queries: QueryRow[];
  trend: PerformanceTrendPoint[];
  deltas: {
    clicks: number | null;
    impressions: number | null;
    ctr: number;
    position: number;
  };
  coverage: {
    queryCount: number;
    queryCountDelta: number;
    top1Count: number;
    top1CountDelta: number;
    top3Count: number;
    top3CountDelta: number;
    top10Count: number;
    top10CountDelta: number;
  };
  topQuery: QueryRow | null;
  /**
   * Always "all". `gsc_daily_query_page` has no country column and GSC's
   * query x page x country cross-section is never synced, so the query
   * attribution below covers every country no matter what the country filter
   * says — while the page's own trend above IS filtered. Saying so is the
   * difference between one honest screen and two contradictory numbers.
   */
  queryAttributionCountryScope: "all";
  requestedCountry: string;
  lastDate: string | null;
  cwv: {
    lcp: {
      value: number;
      status: "good" | "needs-improvement" | "poor";
    } | null;
    inp: {
      value: number;
      status: "good" | "needs-improvement" | "poor";
    } | null;
    cls: {
      value: number;
      status: "good" | "needs-improvement" | "poor";
    } | null;
    capturedAt: string;
    device: string;
  } | null;
  serpKeywords: Array<{
    id: string;
    keyword: string;
    position: number | null;
    change: number | null;
    rankingUrl: string | null;
    targetPageUrl: string | null;
  }>;
};

const emptyPageDetail = (): PageDetailData => ({
  page: null,
  queries: [],
  trend: [],
  deltas: {
    clicks: null,
    impressions: null,
    ctr: 0,
    position: 0,
  },
  coverage: {
    queryCount: 0,
    queryCountDelta: 0,
    top1Count: 0,
    top1CountDelta: 0,
    top3Count: 0,
    top3CountDelta: 0,
    top10Count: 0,
    top10CountDelta: 0,
  },
  topQuery: null,
  queryAttributionCountryScope: "all",
  requestedCountry: "all",
  lastDate: null,
  cwv: null,
  serpKeywords: [],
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
  PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
)}`;
const { data: selectedPageDetailMetricProperty } =
  await useAsyncData<UserPropertyResponse>(
    `user-property:${PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY}`,
    () =>
      userPropertyFetch<UserPropertyResponse>(
        selectedMetricsPropertyPath,
        fetchOptions,
      ),
    {
      default: () => ({
        key: PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
        value: null,
      }),
    },
  );
const selectedPageDetailMetrics = ref<PerformanceChartMetric[]>(
  normalizePerformanceMetrics(selectedPageDetailMetricProperty.value?.value),
);
const selectedPageDetailMetricsPending = ref(false);

const { data: pageDetail } = await useAsyncData(
  `project-page-detail:${projectId}:${pageCuid}`,
  () =>
    $fetch<PageDetailData>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(pageCuid)}?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: emptyPageDetail, watch: [filterQueryString] },
);

const page = computed(() => {
  const selectedPage = pages.value.find((p) => p.id === pageCuid);

  if (selectedPage) return selectedPage;

  const canonicalPage = pageDetail.value.page;

  if (!canonicalPage) return null;

  return (
    pages.value.find((p) => p.id === canonicalPage.id) ?? {
      id: canonicalPage.id,
      url: canonicalPage.url,
      statusCode: canonicalPage.statusCode,
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
    }
  );
});

const pageTitle = computed(() =>
  page.value ? displayUrl(page.value.url) : pageCuid,
);

useHead({ title: () => pageTitle.value });

const crumbs = computed(() => [
  {
    label: "Performance",
    to: localePath(`/project/${projectId}?${filterQueryString.value}`),
  },
  {
    label: "Seiten",
    to: localePath(
      `/project/${projectId}/onpage/pages?${filterQueryString.value}`,
    ),
  },
  { label: pageTitle.value },
]);

const backPath = computed(() =>
  localePath(`/project/${projectId}/onpage/pages?${filterQueryString.value}`),
);

const topQueries = computed(() => pageDetail.value.queries);

const topQueryRows = computed(() =>
  topQueries.value.map((queryRow) => ({
    query: queryRow.query,
    clicks: formatInt(queryRow.clicks),
    impressions: formatInt(queryRow.impressions),
    ctr: formatPct(queryRow.ctr),
    position: formatOptionalPosition(queryRow.position),
    trend: queryRow.change,
    to: queryPath(queryRow),
  })),
);

const topQueryColumns = [
  { key: "query", label: "Suchanfrage" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressions", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
  { key: "trend", label: "Trend", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const queryCoverage = computed(() => ({
  queries: formatInt(pageDetail.value.coverage.queryCount),
  queriesDelta: pageDetail.value.coverage.queryCountDelta,
  top1: formatInt(pageDetail.value.coverage.top1Count),
  top1Delta: pageDetail.value.coverage.top1CountDelta,
  top3: formatInt(pageDetail.value.coverage.top3Count),
  top3Delta: pageDetail.value.coverage.top3CountDelta,
  top10: formatInt(pageDetail.value.coverage.top10Count),
  top10Delta: pageDetail.value.coverage.top10CountDelta,
}));

const pagePerformanceSummary = computed(() => {
  if (pageDetail.value.trend.length > 0) {
    return summarizePerformanceTrendMetrics(pageDetail.value.trend);
  }

  return {
    clicks: page.value?.clicks ?? 0,
    impressions: page.value?.impressions ?? 0,
    ctr: page.value?.ctr ?? 0,
    position: page.value?.position ?? null,
  };
});

type PageMetricCard = {
  key: PerformanceChartMetric;
  label: string;
  value: string;
  change?: string | number;
  tone?: "default" | "success" | "danger" | "warning";
};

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

const pagePerformanceMetricCards = computed<PageMetricCard[]>(() => [
  {
    key: "clicks",
    label: "Klicks",
    value: formatInt(pagePerformanceSummary.value.clicks),
    change: formatSignedPercentDelta(pageDetail.value.deltas.clicks),
    tone: metricChangeTone(nullableDelta(pageDetail.value.deltas.clicks)),
  },
  {
    key: "impressions",
    label: "Impressions",
    value: formatInt(pagePerformanceSummary.value.impressions),
    change: formatSignedPercentDelta(pageDetail.value.deltas.impressions),
    tone: metricChangeTone(nullableDelta(pageDetail.value.deltas.impressions)),
  },
  {
    key: "ctr",
    label: "CTR",
    value: formatPct(pagePerformanceSummary.value.ctr),
    change: formatSignedPointDelta(pageDetail.value.deltas.ctr),
    tone: metricChangeTone(pageDetail.value.deltas.ctr),
  },
  {
    key: "position",
    label: "Position",
    value: formatOptionalPosition(pagePerformanceSummary.value.position),
    change: formatSignedDelta(pageDetail.value.deltas.position),
    tone: metricChangeTone(pageDetail.value.deltas.position, {
      lowerIsBetter: true,
    }),
  },
]);

const pageQueryMetricCards = computed<PageMetricCard[]>(() => [
  {
    key: "queries",
    label: "Queries",
    value: queryCoverage.value.queries,
    change: queryCoverage.value.queriesDelta,
    tone: metricChangeTone(queryCoverage.value.queriesDelta),
  },
  {
    key: "queriesTop1",
    label: "Top 1",
    value: queryCoverage.value.top1,
    change: queryCoverage.value.top1Delta,
    tone: metricChangeTone(queryCoverage.value.top1Delta),
  },
  {
    key: "queriesTop3",
    label: "Top 3",
    value: queryCoverage.value.top3,
    change: queryCoverage.value.top3Delta,
    tone: metricChangeTone(queryCoverage.value.top3Delta),
  },
  {
    key: "queriesTop10",
    label: "Top 10",
    value: queryCoverage.value.top10,
    change: queryCoverage.value.top10Delta,
    tone: metricChangeTone(queryCoverage.value.top10Delta),
  },
]);

const pageMetricCards = computed<PageMetricCard[]>(() => [
  ...pagePerformanceMetricCards.value,
  ...pageQueryMetricCards.value,
]);

watch(selectedPageDetailMetricProperty, (property) => {
  selectedPageDetailMetrics.value = normalizePerformanceMetrics(
    property?.value,
  );
});

const persistSelectedPageDetailMetrics = async (
  metrics: readonly PerformanceChartMetric[],
) => {
  selectedPageDetailMetricsPending.value = true;
  try {
    const response = await userPropertyFetch<UserPropertyResponse>(
      selectedMetricsPropertyPath,
      {
        method: "PUT",
        body: { value: metrics },
      },
    );

    selectedPageDetailMetrics.value = normalizePerformanceMetrics(
      response.value,
    );
  } catch (error) {
    console.error("Failed to save page detail metric selection", error);
  } finally {
    selectedPageDetailMetricsPending.value = false;
  }
};

const toggleSelectedPageDetailMetric = (metric: PerformanceChartMetric) => {
  const nextMetrics = togglePerformanceMetric(
    selectedPageDetailMetrics.value,
    metric,
  );

  if (nextMetrics.join("|") === selectedPageDetailMetrics.value.join("|")) {
    return;
  }

  selectedPageDetailMetrics.value = nextMetrics;
  void persistSelectedPageDetailMetrics(nextMetrics);
};

const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;

const isPageDetailMetricSelected = (metric: PerformanceChartMetric) =>
  selectedPageDetailMetrics.value.includes(metric);

const normalizeUrl = (url: string) =>
  decodeURIComponent(url)
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");

const cwvCapturedAtLabel = computed(() => {
  const cwv = pageDetail.value.cwv;
  if (!cwv) return null;
  return `${new Date(cwv.capturedAt).toLocaleDateString("de-DE")} · ${cwv.device}`;
});

const serpKeywordColumns = [
  { key: "keyword", label: "Keyword" },
  { key: "position", label: "Pos.", align: "right" as const },
  { key: "change", label: "Trend", align: "right" as const },
];

const serpKeywordRows = computed(() =>
  pageDetail.value.serpKeywords.map((keyword) => ({
    id: keyword.id,
    keyword: keyword.keyword,
    position: formatOptionalPosition(keyword.position),
    change: keyword.change,
  })),
);

const queryPath = (query: ProjectKeywordQueryPathRow) =>
  localePath(
    `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
  );

const topQuery = computed(() => pageDetail.value.topQuery);

// True when the user has narrowed to one country but the query attribution
// cannot be narrowed with it (see PageDetailData.queryAttributionCountryScope).
const queryAttributionIgnoresCountry = computed(
  () =>
    pageDetail.value.requestedCountry !== "all" &&
    pageDetail.value.queryAttributionCountryScope === "all",
);

const dateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const dateTimeFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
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
  const trend = pageDetail.value.trend;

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

const pageStatus = computed(() => pageDetail.value.page);

const statusLabel = (statusCode: number | null | undefined) =>
  typeof statusCode === "number" && statusCode !== 0
    ? `HTTP ${statusCode}`
    : "Nicht verfügbar";

const statusTimeline = computed(() =>
  buildPageStatusTimeline(pageStatus.value?.statusHistory ?? []),
);

const statusTimelineSummary = computed(() => {
  const firstEntry = statusTimeline.value[0];

  if (!firstEntry) return "0 Änderungen";

  return `${formatInt(firstEntry.visibleChanges)} Änderungen aus ${formatInt(firstEntry.totalChecks)} Checks`;
});

const hasNoindexMeta = (metaRobots: string | null | undefined) =>
  metaRobots
    ?.toLowerCase()
    .split(",")
    .map((directive) => directive.trim())
    .includes("noindex") ?? false;

const indexability = computed<"index" | "noindex" | "unknown">(() => {
  const status = pageStatus.value;

  if (!status || typeof status.statusCode !== "number") return "unknown";
  if (status.statusCode < 200 || status.statusCode >= 300) return "noindex";
  if (status.robotsBlocked === true) return "noindex";
  if (hasNoindexMeta(status.metaRobots)) return "noindex";
  if (status.robotsBlocked === false) return "index";

  return "unknown";
});

const indexStatusLabel = computed(() => {
  if (indexability.value === "index") return "Index";
  if (indexability.value === "noindex") return "No index";
  return "Unbekannt";
});

const indexBadgeClass = computed(() => {
  if (indexability.value === "index") {
    return "border-success/40 bg-success/10 text-success";
  }
  if (indexability.value === "noindex") {
    return "border-destructive/40 bg-destructive/10 text-destructive";
  }

  return "border-border text-muted-foreground";
});

const statusBadgeClass = (statusCode: number | null | undefined) => {
  if (typeof statusCode !== "number") {
    return "border-border text-muted-foreground";
  }
  if (statusCode >= 200 && statusCode < 300) {
    return "border-success/40 bg-success/10 text-success";
  }
  if (statusCode >= 300 && statusCode < 400) {
    return "border-warning/40 bg-warning/10 text-warning";
  }
  if (statusCode >= 400) {
    return "border-destructive/40 bg-destructive/10 text-destructive";
  }

  return "border-border text-muted-foreground";
};

const statusTimelineBadgeClass = (
  entry: (typeof statusTimeline.value)[number],
) => {
  if (entry.kind === "technical-error") {
    return "border-warning/40 bg-warning/10 text-warning";
  }

  return statusBadgeClass(entry.statusCode);
};

const formatDateTime = (value: string | null) => {
  if (!value) return "Nicht verfügbar";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return dateTimeFormatter.format(date);
};

const formatDate = (value: string | null) => {
  if (!value) return "Nicht verfügbar";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return dateLabelFormatter.format(date);
};

const canonicalLabel = computed(() => {
  const status = pageStatus.value;
  const pageUrl = page.value?.url;

  if (!status?.canonicalUrl) return "Nicht verfügbar";
  if (pageUrl && normalizeUrl(status.canonicalUrl) === normalizeUrl(pageUrl)) {
    return "Selbst-kanonisch";
  }

  return displayUrl(status.canonicalUrl);
});

const sitemapDiscoveredLabel = computed(
  () => pageStatus.value?.discoveredVia ?? "Nein",
);

const robotsLabel = computed(() => {
  const blocked = pageStatus.value?.robotsBlocked;

  if (blocked === true) return "Blockiert";
  if (blocked === false) return "Nicht blockiert";
  return "Nicht geprüft";
});

const metaRobotsLabel = computed(
  () => pageStatus.value?.metaRobots ?? "Nicht gesetzt",
);

const finalUrlDiffers = computed(() => {
  const status = pageStatus.value;
  const pageUrl = page.value?.url;

  if (!status?.finalUrl || !pageUrl) return false;

  return normalizeUrl(status.finalUrl) !== normalizeUrl(pageUrl);
});

const hasRedirect = computed(
  () =>
    (pageStatus.value?.redirectChain.length ?? 0) > 0 || finalUrlDiffers.value,
);

const redirectTargets = computed(() => {
  const status = pageStatus.value;

  if (!status) return [];

  return [...status.redirectChain, status.finalUrl].filter(
    (url): url is string => typeof url === "string" && url.length > 0,
  );
});
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="pageTitle" :crumbs="crumbs">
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

      <template v-if="page">
        <div
          class="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2 xl:grid-cols-4"
        >
          <AppMetricCard
            v-for="card in pageMetricCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
            selectable
            :selected="isPageDetailMetricSelected(card.key)"
            :accent-color="metricColor(card.key)"
            :aria-busy="selectedPageDetailMetricsPending"
            @toggle="toggleSelectedPageDetailMetric(card.key)"
          />
        </div>

        <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div class="space-y-4">
            <AppPrototypeTrendChart
              v-if="pageDetail.trend.length > 0"
              :trend="pageDetail.trend"
              :date-range="performanceDateRange"
              :date-range-label="trendDateRangeLabel"
              :selected-metrics="selectedPageDetailMetrics"
              :annotation-endpoint="`/api/projects/${encodeURIComponent(projectId)}/annotations`"
              :annotation-filter="
                pageDetail.page?.url ? { page: pageDetail.page.url } : undefined
              "
              :annotation-context="{
                pages: pageDetail.page?.url ? [pageDetail.page.url] : [],
                keywords: topQuery?.query ? [topQuery.query] : [],
              }"
              :annotation-default-links="{
                pages: pageDetail.page?.url ? [pageDetail.page.url] : [],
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
                Keine seitenspezifischen Verlaufsdaten verfügbar.
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Core Web Vitals</h2>
              </div>
              <div class="grid gap-0 md:grid-cols-3">
                <div
                  class="border-b border-border p-4 md:border-b-0 md:border-r"
                >
                  <div
                    class="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase text-muted-foreground"
                  >
                    <span>LCP</span>
                    <AppCwvBadge
                      v-if="pageDetail.cwv?.lcp"
                      :status="pageDetail.cwv.lcp.status"
                    />
                  </div>
                  <p class="mt-3 text-2xl font-bold tabular-nums">
                    {{
                      pageDetail.cwv?.lcp ? `${pageDetail.cwv.lcp.value}s` : "—"
                    }}
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    Largest Contentful Paint
                  </p>
                </div>
                <div
                  class="border-b border-border p-4 md:border-b-0 md:border-r"
                >
                  <div
                    class="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase text-muted-foreground"
                  >
                    <span>INP</span>
                    <AppCwvBadge
                      v-if="pageDetail.cwv?.inp"
                      :status="pageDetail.cwv.inp.status"
                    />
                  </div>
                  <p class="mt-3 text-2xl font-bold tabular-nums">
                    {{
                      pageDetail.cwv?.inp
                        ? `${pageDetail.cwv.inp.value}ms`
                        : "—"
                    }}
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    Interaction to Next Paint
                  </p>
                </div>
                <div class="p-4">
                  <div
                    class="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase text-muted-foreground"
                  >
                    <span>CLS</span>
                    <AppCwvBadge
                      v-if="pageDetail.cwv?.cls"
                      :status="pageDetail.cwv.cls.status"
                    />
                  </div>
                  <p class="mt-3 text-2xl font-bold tabular-nums">
                    {{ pageDetail.cwv?.cls ? pageDetail.cwv.cls.value : "—" }}
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    Cumulative Layout Shift
                  </p>
                </div>
              </div>
              <div
                class="border-t border-border px-4 py-3 text-xs text-muted-foreground"
              >
                {{
                  cwvCapturedAtLabel
                    ? `Gemessen: ${cwvCapturedAtLabel}`
                    : "Keine Messung verfügbar"
                }}
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Suchanfragen</h2>
                <div class="flex items-center gap-2">
                  <span
                    v-if="queryAttributionIgnoresCountry"
                    class="inline-flex rounded-sm border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400"
                    title="Google Search Console liefert keine Aufschlüsselung nach Suchanfrage, Seite und Land zugleich. Diese Tabelle umfasst daher alle Länder, während der Verlauf oben gefiltert ist."
                  >
                    Alle Länder
                  </span>
                  <span class="text-xs text-muted-foreground">
                    {{ formatInt(topQueries.length) }} Anfragen
                  </span>
                </div>
              </div>
              <div class="overflow-x-auto">
                <AppPrototypeDataTable
                  :columns="topQueryColumns"
                  :rows="topQueryRows"
                  :row-to="rowDestination"
                  empty-text="Keine seitenspezifischen Suchanfragen verfügbar."
                >
                  <template #cell-trend="{ row }">
                    <AppRankDeltaCell :change="row.trend as number" />
                  </template>
                </AppPrototypeDataTable>
              </div>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">SERP-Rankings</h2>
                <span class="text-xs text-muted-foreground">
                  {{ formatInt(serpKeywordRows.length) }} Keywords
                </span>
              </div>
              <div class="overflow-x-auto">
                <AppPrototypeDataTable
                  :columns="serpKeywordColumns"
                  :rows="serpKeywordRows"
                  empty-text="Keine SERP-Trackings für diese Seite."
                >
                  <template #cell-change="{ row }">
                    <AppRankDeltaCell :change="row.change as NullableNumber" />
                  </template>
                </AppPrototypeDataTable>
              </div>
            </div>
          </div>

          <aside class="space-y-4">
            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Index-Status</h2>
                <span
                  :class="[
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                    indexBadgeClass,
                  ]"
                >
                  <span class="size-1.5 rounded-full bg-current" />
                  {{ indexStatusLabel }}
                </span>
              </div>
              <dl class="divide-y divide-border px-4 text-xs">
                <div class="flex justify-between gap-4 py-2.5">
                  <dt class="text-muted-foreground">Erstmals gefunden</dt>
                  <dd class="text-right font-mono">
                    {{ formatDate(pageStatus?.firstFoundAt ?? null) }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-2.5">
                  <dt class="text-muted-foreground">Sitemap discovered</dt>
                  <dd class="max-w-[190px] truncate text-right font-mono">
                    {{ sitemapDiscoveredLabel }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-2.5">
                  <dt class="text-muted-foreground">Letzter Crawl</dt>
                  <dd class="text-right font-mono">
                    {{ formatDateTime(pageStatus?.lastStatusCheckAt ?? null) }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-2.5">
                  <dt class="text-muted-foreground">Kanonisch</dt>
                  <dd class="max-w-[190px] truncate text-right font-mono">
                    {{ canonicalLabel }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-2.5">
                  <dt class="text-muted-foreground">robots.txt</dt>
                  <dd class="text-right font-mono">{{ robotsLabel }}</dd>
                </div>
                <div class="flex justify-between gap-4 py-2.5">
                  <dt class="text-muted-foreground">Meta robots</dt>
                  <dd class="max-w-[190px] truncate text-right font-mono">
                    {{ metaRobotsLabel }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4 py-2.5">
                  <dt class="text-muted-foreground">HTTP-Status</dt>
                  <dd
                    :class="[
                      'text-right font-mono',
                      pageStatus?.statusCode && pageStatus.statusCode >= 400
                        ? 'text-destructive'
                        : 'text-foreground',
                    ]"
                  >
                    {{ statusLabel(pageStatus?.statusCode) }}
                  </dd>
                </div>
              </dl>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Weiterleitungen</h2>
                <span
                  :class="[
                    'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold',
                    hasRedirect
                      ? 'border-warning/40 bg-warning/10 text-warning'
                      : 'border-success/40 bg-success/10 text-success',
                  ]"
                >
                  <span class="size-1.5 rounded-full bg-current" />
                  {{ hasRedirect ? "Redirect" : "Kein Redirect" }}
                </span>
              </div>
              <div v-if="hasRedirect" class="divide-y divide-border px-4">
                <div
                  v-for="(target, index) in redirectTargets"
                  :key="`${index}-${target}`"
                  class="py-3 text-sm"
                >
                  <p class="text-xs text-muted-foreground">
                    {{ index === redirectTargets.length - 1 ? "Ziel" : "Hop" }}
                  </p>
                  <p class="mt-1 truncate font-mono">
                    {{ displayUrl(target) }}
                  </p>
                </div>
              </div>
              <p v-else class="px-4 py-5 text-sm italic text-muted-foreground">
                Diese URL leitet nicht weiter.
              </p>
            </div>

            <div class="prototype-card overflow-hidden">
              <div
                class="flex items-center justify-between border-b border-border px-4 py-3"
              >
                <h2 class="text-sm font-semibold">Status-Verlauf</h2>
                <span class="text-xs text-muted-foreground">
                  {{ statusTimelineSummary }}
                </span>
              </div>
              <div
                v-if="statusTimeline.length"
                class="divide-y divide-border px-4 text-xs"
              >
                <div
                  v-for="(entry, index) in statusTimeline"
                  :key="`${entry.checkedAt}-${entry.label}-${index}`"
                  class="py-3"
                >
                  <div class="flex items-center justify-between gap-4">
                    <span class="text-muted-foreground">
                      {{ formatDateTime(entry.checkedAt) }}
                    </span>
                    <span
                      :class="[
                        'rounded-sm border px-2 py-0.5 font-mono font-medium',
                        statusTimelineBadgeClass(entry),
                      ]"
                    >
                      {{ entry.label }}
                    </span>
                  </div>
                  <p
                    v-if="entry.detail"
                    class="mt-2 break-words text-muted-foreground"
                  >
                    {{ entry.detail }}
                  </p>
                  <p
                    v-if="entry.hiddenLabel"
                    class="mt-2 text-muted-foreground"
                  >
                    {{ entry.hiddenLabel }}
                  </p>
                </div>
              </div>
              <p v-else class="px-4 py-4 text-sm text-muted-foreground">
                Keine Status-Check-Historie verfügbar.
              </p>
            </div>

            <div class="prototype-card overflow-hidden">
              <div class="border-b border-border px-4 py-3">
                <h2 class="text-sm font-semibold">Ziel-Suchanfrage</h2>
              </div>
              <div class="px-4 py-4">
                <NuxtLink
                  v-if="topQuery"
                  :to="queryPath(topQuery)"
                  class="font-mono text-sm text-primary"
                >
                  {{ topQuery.query }}
                </NuxtLink>
                <p v-else class="text-sm text-muted-foreground">
                  Keine Ziel-Suchanfrage verfügbar.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <div v-else class="prototype-card p-6">
        <div class="max-w-xl">
          <h2 class="text-base font-semibold">Seite nicht gefunden</h2>
          <p class="mt-2 text-sm text-muted-foreground">
            Für "{{ pageCuid }}" liegen in diesem Projekt aktuell keine
            Performance-Daten vor.
          </p>
          <NuxtLink
            :to="backPath"
            class="mt-4 inline-flex text-sm font-medium text-primary"
          >
            Zurück zu Seiten
          </NuxtLink>
        </div>
      </div>
    </section>
  </div>
</template>
