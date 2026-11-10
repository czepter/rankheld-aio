<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import {
  displayUrl,
  formatInt,
  metricChangeTone,
  formatPct,
  formatPosition,
  mostExtremeTrendItems,
} from "~/utils/prototype-format";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";
import { projectPagePath } from "~/utils/project-page-paths";
import { formatProjectLastUpdatedText } from "~/utils/project-last-updated";
import type { ProjectPageListItem } from "~/composables/useProjectData";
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
const setupChecklistRef = ref<{ refresh: () => void } | null>(null);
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

// `queryClicks` — the clicks that DID land on a named query — was in the
// payload and unused, so the note stated a number with nothing to measure it
// against. With the denominator it reads as a share.
const namedQueryClicks = computed(() => overview.value?.queryClicks ?? 0);

const anonymizedQueryClickText = computed(() => {
  const anonymized = anonymizedQueryClicks.value;
  const total = anonymized + namedQueryClicks.value;
  const share =
    total > 0 ? ` (${Math.round((anonymized / total) * 100)} %)` : "";

  return `${formatInt(anonymized)} von ${formatInt(total)} Klicks${share} sind von Google anonymisiert und keiner Suchanfrage zugeordnet.`;
});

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
    change: query.change,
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
    change: query.change,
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
    change: query.change,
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
    change: page.change ?? null,
    to: localePath(projectPagePath(projectId, page)),
  })),
);

const topPageUpTrendRows = computed(() =>
  topPageUpChanges.value.map((page) => ({
    page: page.title ?? displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    change: page.change ?? null,
    to: localePath(projectPagePath(projectId, page)),
  })),
);

const topPageDownTrendRows = computed(() =>
  topPageDownChanges.value.map((page) => ({
    page: page.title ?? displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    change: page.change ?? null,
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

/* ── The two remaining sources the Overall board needs ────────────────────── */

const overviewFetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

type OnpageSummary = {
  pagesLive: number;
  httpErrors: number;
  cwvGoodPct: number | null;
  cwvMeasured: number;
  /** p75 of each page's newest CWV run. INP and CLS ride the same payload
   *  and are shown on the OnPage board; the summary band carries the one
   *  number that says how bad, next to the share that says how many. */
  lcpP75: number | null;
  sitemapCovered: number;
  sitemapMissing: number;
  sitemapCoveragePct: number | null;
};

const { data: onpage } = await useAsyncData(
  computed(() => `overview-onpage:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<{
      trend: PerformanceTrendPoint[];
      summary: OnpageSummary | null;
      deltas: Record<string, number | null>;
      measuredOn: string | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/onpage-trend?${filterQueryString.value}`,
      overviewFetchOptions,
    ),
  {
    default: () => ({
      trend: [] as PerformanceTrendPoint[],
      summary: null as OnpageSummary | null,
      deltas: {} as Record<string, number | null>,
      measuredOn: null as string | null,
    }),
    watch: [filterQueryString],
  },
);

type AttentionItem = {
  key: string;
  severity: "danger" | "warning" | "muted";
  text: string;
  count: number;
  path: string;
  actionLabel: string;
};

const { data: attention } = await useAsyncData(
  `overview-attention:${projectId}`,
  () =>
    $fetch<{ items: AttentionItem[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/attention`,
      overviewFetchOptions,
    ),
  { default: () => ({ items: [] as AttentionItem[] }) },
);

type MoverRow = {
  key: string;
  source: "gsc" | "serp" | "onpage";
  label: string;
  delta: number;
  unit: string;
  current: string;
  path: string | null;
};

const { data: moversData } = await useAsyncData(
  computed(() => `overview-movers:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<{ movers: MoverRow[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/movers?${filterQueryString.value}`,
      overviewFetchOptions,
    ),
  { default: () => ({ movers: [] as MoverRow[] }), watch: [filterQueryString] },
);

const SOURCE_COLORS = {
  gsc: "#4285f4",
  serp: "#34a853",
  onpage: "#ff7043",
} as const;

const SOURCE_LABELS = {
  gsc: "GSC",
  serp: "SERP",
  onpage: "OnPage",
} as const;

const sourceStrip = computed(() => [
  {
    key: "gsc",
    label: "Search Console",
    color: SOURCE_COLORS.gsc,
    status: (hasGscConnection.value ? "ok" : "unknown") as
      "ok" | "running" | "error" | "unknown",
    meta: hasGscConnection.value
      ? `Zuletzt synchronisiert: ${formatProjectLastUpdatedText(project.value?.lastSyncAt, new Date()) || "unbekannt"}`
      : "Nicht verbunden",
    to: performancePath(`/project/${projectId}/search-console`),
  },
  {
    key: "serp",
    label: "SERP Tracking",
    color: SOURCE_COLORS.serp,
    status: "unknown" as const,
    meta: "Tagesmessung der getrackten Keywords",
    to: performancePath(`/project/${projectId}/serp-tracking`),
  },
  {
    key: "onpage",
    label: "OnPage",
    color: SOURCE_COLORS.onpage,
    status: (onpage.value.measuredOn ? "ok" : "unknown") as
      "ok" | "running" | "error" | "unknown",
    meta: onpage.value.measuredOn
      ? `Rollup vom ${onpage.value.measuredOn}`
      : "Noch kein Rollup — der Verlauf beginnt mit dem ersten Lauf",
    to: performancePath(`/project/${projectId}/onpage`),
  },
]);

const onpageDelta = (key: string) => {
  const value = onpage.value.deltas[key];
  return typeof value === "number" && value !== 0 ? value : undefined;
};

const onpageMetricCards = computed(() => {
  const summary = onpage.value.summary;

  return [
    {
      key: "pagesLive" as const,
      label: "Seiten live",
      value: formatInt(summary?.pagesLive ?? 0),
      change: onpageDelta("pagesLive"),
      tone: undefined as ReturnType<typeof metricChangeTone> | undefined,
      unit: undefined as string | undefined,
      caption: undefined as string | undefined,
    },
    {
      key: "httpErrors" as const,
      label: "HTTP-Fehler",
      value: formatInt(summary?.httpErrors ?? 0),
      change: onpageDelta("httpErrors"),
      tone: metricChangeTone(onpageDelta("httpErrors"), {
        lowerIsBetter: true,
      }),
      unit: undefined,
      caption: "4xx + 5xx",
    },
    {
      key: "cwvGoodPct" as const,
      label: "CWV gut",
      value:
        summary?.cwvGoodPct === null || summary === null
          ? "—"
          : `${summary.cwvGoodPct}`,
      change: onpageDelta("cwvGoodPct"),
      tone: undefined,
      unit: "%",
      caption: summary
        ? `${formatInt(summary.cwvMeasured)} Seiten gemessen`
        : undefined,
    },
    {
      key: "lcpP75" as const,
      label: "LCP p75",
      value:
        summary?.lcpP75 == null ? "—" : lcpFormatter.format(summary.lcpP75),
      change: onpageDelta("lcpP75"),
      // Lower is better, so a rising value is the red delta; the card's
      // sign-based default would paint it green.
      tone: metricChangeTone(onpageDelta("lcpP75"), { lowerIsBetter: true }),
      unit: summary?.lcpP75 == null ? undefined : "s",
      caption: "Ziel ≤ 2,5 s",
    },
    {
      key: "sitemapCoveragePct" as const,
      label: "Sitemap-Abdeckung",
      value:
        summary?.sitemapCoveragePct === null || summary === null
          ? "—"
          : `${summary.sitemapCoveragePct}`,
      change: onpageDelta("sitemapCoveragePct"),
      tone: undefined,
      unit: "%",
      caption: summary
        ? `${formatInt(summary.sitemapCovered)} von ${formatInt(summary.sitemapCovered + summary.sitemapMissing)}`
        : undefined,
    },
  ];
});

const lcpFormatter = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const moverColumns = [
  { key: "label", label: "Objekt" },
  { key: "source", label: "Quelle" },
  { key: "delta", label: "Veränderung", align: "right" as const },
  { key: "current", label: "Stand", align: "right" as const },
];

const moverRows = computed<Record<string, TableCellValue>[]>(() =>
  moversData.value.movers.map((mover) => ({
    key: mover.key,
    label: mover.label,
    source: mover.source,
    delta: mover.delta,
    unit: mover.unit,
    current: mover.current,
    to: mover.path ? performancePath(`/project/${projectId}${mover.path}`) : "",
  })),
);

const attentionItems = computed(() =>
  attention.value.items.map((item) => ({
    key: item.key,
    severity: item.severity,
    text: item.text,
    count: item.count,
    to: performancePath(`/project/${projectId}${item.path}`),
    actionLabel: item.actionLabel,
  })),
);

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

// The SERP band shows the SERP board's own tiles (tracked-keyword measurements),
// not the GSC-derived ranking counts `overview` still carries.
const { data: rankingsData } = useKeywordRankings(projectId);
const { data: serpTrendData } = useSerpTrend(projectId, () => ({
  startDate: performanceFilters.value.startDate,
  endDate: performanceFilters.value.endDate,
  compare: performanceFilters.value.compare,
}));
const serpKpiCards = useSerpKpiCards(
  () => rankingsData.value.summary,
  () => serpTrendData.value,
);
// Tiles without a daily series drop out.
const serpMetricCards = computed(() =>
  serpKpiCards.value.filter(
    (card): card is typeof card & { metric: PerformanceChartMetric } =>
      card.metric !== null,
  ),
);

// One chart, three sources, joined by day. GSC's own ranking counts are
// dropped so the SERP series is the only one behind those metric keys.
const chartTrend = computed<PerformanceTrendPoint[]>(() => {
  const byDate = new Map<string, PerformanceTrendPoint>();
  const add = (point: PerformanceTrendPoint) =>
    byDate.set(point.date, { ...byDate.get(point.date), ...point });

  for (const {
    keywordsTop1: _top1,
    keywordsTop3: _top3,
    keywordsTop10: _top10,
    pagesTop10: _pagesTop10,
    ...gscPoint
  } of overview.value?.trend ?? []) {
    add(gscPoint);
  }
  for (const point of serpTrendData.value.trend) {
    add({
      date: point.date,
      serpPosition: point.avgPosition ?? undefined,
      rankingCount: point.rankingCount ?? undefined,
      keywordsTop1: point.top1 ?? undefined,
      keywordsTop3: point.top3 ?? undefined,
      keywordsTop10: point.top10 ?? undefined,
      pagesTop3: point.pagesTop3 ?? undefined,
      pagesTop10: point.pagesTop10 ?? undefined,
      visibilityScore: point.visibilityScore ?? undefined,
      serpMeasuredDepth: point.measuredDepth ?? undefined,
      serpIncompleteKeywords: point.incompleteCount,
      serpUnitCount: point.unitCount,
    });
  }
  for (const point of onpage.value.trend) add(point);

  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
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

      <AppProjectSetupChecklist
        ref="setupChecklistRef"
        :project-id="projectId"
        @add-annotation="performanceChartRef?.openAnnotationDialog()"
      />

      <AppSourceStatusStrip :sources="sourceStrip" />

      <AppMetricBand
        label="Search Console"
        color="#4285f4"
        :meta="trendDateRangeLabel"
        :to="performancePath(`/project/${projectId}/search-console`)"
        cta-label="GSC-Dashboard"
        :cols="4"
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
      </AppMetricBand>

      <AppMetricBand
        label="SERP Tracking"
        color="#34a853"
        :meta="`${formatInt(rankingsData.summary.trackedCount)} getrackte Keywords`"
        :to="performancePath(`/project/${projectId}/serp-tracking`)"
        cta-label="SERP-Dashboard"
        :cols="serpMetricCards.length"
      >
        <AppMetricCard
          v-for="card in serpMetricCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
          :change="card.change"
          :tone="card.tone"
          :caption="card.caption"
          :info="card.info"
          selectable
          :selected="isPerformanceMetricSelected(card.metric)"
          :accent-color="metricColor(card.metric)"
          :aria-busy="selectedPerformanceMetricsPending"
          @toggle="toggleSelectedPerformanceMetric(card.metric)"
        />
      </AppMetricBand>

      <AppMetricBand
        label="OnPage"
        color="#ff7043"
        :meta="
          onpage.measuredOn
            ? `Rollup vom ${onpage.measuredOn}`
            : 'Noch kein Rollup'
        "
        :to="performancePath(`/project/${projectId}/onpage`)"
        cta-label="OnPage-Dashboard"
        :cols="5"
      >
        <AppMetricCard
          v-for="card in onpageMetricCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
          :change="card.change"
          :caption="card.caption"
          :tone="card.tone"
          :unit="card.unit"
          selectable
          :selected="isPerformanceMetricSelected(card.key)"
          :accent-color="metricColor(card.key)"
          :aria-busy="selectedPerformanceMetricsPending"
          @toggle="toggleSelectedPerformanceMetric(card.key)"
        />
      </AppMetricBand>

      <AppPrototypeTrendChart
        ref="performanceChartRef"
        :trend="chartTrend"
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
        @annotation-created="setupChecklistRef?.refresh()"
        @select-point="openDailyPerformanceDetails"
        @update:model-value="persistSelectedPerformanceChartScale"
        @update:show-trend-line="persistPerformanceTrendLine"
      />

      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Größte Bewegungen</h2>
          </div>
          <AppPrototypeDataTable
            :columns="moverColumns"
            :rows="moverRows"
            empty-text="Keine nennenswerten Bewegungen im Zeitraum."
            :row-to="(row) => (row.to as string) || undefined"
          >
            <template #cell-source="{ row }">
              <span
                class="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
              >
                <span
                  class="size-[7px] rounded-full"
                  :style="{
                    backgroundColor:
                      SOURCE_COLORS[row.source as keyof typeof SOURCE_COLORS],
                  }"
                  aria-hidden="true"
                />
                {{ SOURCE_LABELS[row.source as keyof typeof SOURCE_LABELS] }}
              </span>
            </template>
            <template #cell-delta="{ row }">
              <AppRankDeltaCell
                :change="row.delta as number"
                :lower-is-better="row.source === 'onpage'"
                :suffix="row.unit as string"
              />
            </template>
          </AppPrototypeDataTable>
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Handlungsbedarf</h2>
          </div>
          <AppActionList
            :items="attentionItems"
            empty-text="Nichts Offenes — keine Fehler, keine Abstürze, keine Lücken."
          />
        </div>
      </div>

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
          >
            <template #cell-change="{ row }">
              <AppRankDeltaCell :change="row.change as number" />
            </template>
          </AppPrototypeDataTable>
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
          >
            <template #cell-change="{ row }">
              <AppRankDeltaCell :change="row.change as number" />
            </template>
          </AppPrototypeDataTable>
          <div
            v-if="unattributedPageClicks > 0"
            class="border-t border-border px-4 py-3 text-xs text-muted-foreground"
          >
            {{ unattributedPageClickText }}
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
