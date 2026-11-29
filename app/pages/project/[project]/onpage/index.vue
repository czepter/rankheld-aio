<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { displayUrl, formatInt, formatPct } from "~/utils/prototype-format";
import { projectPagePath } from "~/utils/project-page-paths";
import type { CwvStatus } from "~/composables/useProjectData";
import type { PageGroupListResponse } from "~~/shared/types/page-groups";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  DEFAULT_PROJECT_PERFORMANCE_FILTERS,
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";
import {
  getPerformanceMetricDefinition,
  PROJECT_ONPAGE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_ONPAGE_TREND_LINE_PROPERTY_KEY,
  type PerformanceChartMetric,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";

type DataRow = Record<string, TableCellValue>;

definePageMeta({ middleware: "auth", layout: "app", title: "OnPage" });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

const visibleFilterQuery = (filters: Partial<ProjectPerformanceFilters>) => {
  const query = projectPerformanceFiltersToQuery({
    ...performanceFilters.value,
    ...filters,
    searchType: DEFAULT_PROJECT_PERFORMANCE_FILTERS.searchType,
    device: DEFAULT_PROJECT_PERFORMANCE_FILTERS.device,
    country: DEFAULT_PROJECT_PERFORMANCE_FILTERS.country,
  });

  return {
    startDate: query.startDate,
    endDate: query.endDate,
    compare: query.compare,
  };
};

const filterQueryString = computed(() =>
  new URLSearchParams(visibleFilterQuery({})).toString(),
);

const updateFilters = (filters: Partial<ProjectPerformanceFilters>) =>
  router.replace({ query: visibleFilterQuery(filters) });

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

/* ── Trend, KPIs and the chart ───────────────────────────────────────────── */

type OnpageTrendResponse = {
  trend: PerformanceTrendPoint[];
  summary: {
    pagesLive: number;
    pagesPending: number;
    pagesUnreachable: number;
    http2xx: number;
    http3xx: number;
    http4xx: number;
    http5xx: number;
    httpUnknown: number;
    httpErrors: number;
    cwvGoodPct: number | null;
    cwvMeasured: number;
    lcpP75: number | null;
    inpP75: number | null;
    clsP75: number | null;
    sitemapCovered: number;
    sitemapMissing: number;
    sitemapOrphaned: number;
    sitemapCoveragePct: number | null;
  } | null;
  deltas: Record<string, number | null>;
  measuredOn: string | null;
};

const { data: onpageTrend } = await useAsyncData(
  computed(() => `onpage-trend:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<OnpageTrendResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/onpage-trend?${filterQueryString.value}`,
      fetchOptions,
    ),
  {
    default: (): OnpageTrendResponse => ({
      trend: [],
      summary: null,
      deltas: {},
      measuredOn: null,
    }),
    watch: [filterQueryString],
  },
);

const {
  selectedMetrics,
  pending: metricsPending,
  toggleMetric,
  chartScale,
  setChartScale,
  trendLine,
  setTrendLine,
} = useChartMetricPreferences(
  {
    selectedMetrics: PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY,
    chartScale: PROJECT_ONPAGE_CHART_SCALE_PROPERTY_KEY,
    trendLine: PROJECT_ONPAGE_TREND_LINE_PROPERTY_KEY,
  },
  { metrics: ["pagesLive", "http4xx"] },
);

const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;

const delta = (key: string) => {
  const value = onpageTrend.value.deltas[key];
  if (typeof value !== "number" || value === 0) return undefined;
  return value;
};

const lifecycleCards = computed(() => {
  const summary = onpageTrend.value.summary;

  return [
    {
      key: "pagesLive" as const,
      label: "Live",
      value: formatInt(summary?.pagesLive ?? 0),
      change: delta("pagesLive"),
      tone: undefined,
    },
    {
      key: "pagesPending" as const,
      label: "Ausstehend",
      value: formatInt(summary?.pagesPending ?? 0),
      change: delta("pagesPending"),
      tone: "default" as const,
    },
    {
      key: "pagesUnreachable" as const,
      label: "Nicht erreichbar",
      value: formatInt(summary?.pagesUnreachable ?? 0),
      change: delta("pagesUnreachable"),
      // More unreachable pages is worse regardless of the delta's sign, so the
      // tone is fixed rather than derived from it.
      tone:
        (summary?.pagesUnreachable ?? 0) > 0 ? ("warning" as const) : undefined,
    },
  ];
});

const httpCards = computed(() => {
  const summary = onpageTrend.value.summary;

  return [
    {
      key: "http2xx" as const,
      label: "HTTP 2xx",
      value: formatInt(summary?.http2xx ?? 0),
      tone: undefined,
    },
    {
      key: "http3xx" as const,
      label: "HTTP 3xx",
      value: formatInt(summary?.http3xx ?? 0),
      tone: undefined,
    },
    {
      key: "http4xx" as const,
      label: "HTTP 4xx",
      value: formatInt(summary?.http4xx ?? 0),
      tone: (summary?.http4xx ?? 0) > 0 ? ("danger" as const) : undefined,
    },
    {
      key: "http5xx" as const,
      label: "HTTP 5xx",
      value: formatInt(summary?.http5xx ?? 0),
      tone: (summary?.http5xx ?? 0) > 0 ? ("danger" as const) : undefined,
    },
    {
      key: "httpUnknown" as const,
      label: "Unbekannt",
      value: formatInt(summary?.httpUnknown ?? 0),
      tone: undefined,
    },
  ];
});

const vitalFormatter = (digits: number) =>
  new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

/** p75 of each page's newest CWV run. Lower is better, so a rising value is
 *  the red delta — the card's default sign-based colouring would invert it. */
const vitalCards = (summary: OnpageTrendResponse["summary"]) =>
  (
    [
      {
        key: "lcpP75",
        label: "LCP p75",
        unit: "s",
        digits: 1,
        target: "≤ 2,5 s",
      },
      {
        key: "inpP75",
        label: "INP p75",
        unit: "ms",
        digits: 0,
        target: "≤ 200 ms",
      },
      {
        key: "clsP75",
        label: "CLS p75",
        unit: undefined,
        digits: 2,
        target: "≤ 0,1",
      },
    ] as const
  ).map((vital) => {
    const value = summary?.[vital.key] ?? null;
    const change = delta(vital.key);
    return {
      key: vital.key,
      label: vital.label,
      value: value === null ? "—" : vitalFormatter(vital.digits).format(value),
      unit: value === null ? undefined : vital.unit,
      change,
      caption: `Ziel ${vital.target}`,
      tone:
        change === undefined
          ? undefined
          : change > 0
            ? ("danger" as const)
            : ("success" as const),
    };
  });

// The CWV and sitemap panels below break these down; the tiles carry the one
// number the chart can draw a line for.
const qualityCards = computed(() => {
  const summary = onpageTrend.value.summary;
  const pct = (value: number | null | undefined) =>
    typeof value === "number" ? formatPct(value) : "—";
  const sitemapTotal =
    (summary?.sitemapCovered ?? 0) + (summary?.sitemapMissing ?? 0);

  return [
    {
      key: "httpErrors" as const,
      label: "HTTP-Fehler",
      value: formatInt(summary?.httpErrors ?? 0),
      unit: undefined,
      change: delta("httpErrors"),
      caption: "4xx + 5xx",
      tone: (summary?.httpErrors ?? 0) > 0 ? ("danger" as const) : undefined,
    },
    {
      key: "cwvGoodPct" as const,
      label: "CWV gut",
      value: pct(summary?.cwvGoodPct),
      unit: undefined,
      change: delta("cwvGoodPct"),
      caption: `${formatInt(summary?.cwvMeasured ?? 0)} Seiten gemessen`,
      tone: undefined,
    },
    ...vitalCards(summary),
    {
      key: "sitemapCoveragePct" as const,
      label: "Sitemap-Abdeckung",
      value: pct(summary?.sitemapCoveragePct),
      unit: undefined,
      change: delta("sitemapCoveragePct"),
      caption: `${formatInt(summary?.sitemapCovered ?? 0)} von ${formatInt(sitemapTotal)} Seiten`,
      tone:
        (summary?.sitemapMissing ?? 0) > 0 ? ("warning" as const) : undefined,
    },
  ];
});

const chartDateRange = computed(() => ({
  start: performanceFilters.value.startDate,
  end: performanceFilters.value.endDate,
}));

const dateFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const formatDay = (iso: string | null) => {
  if (!iso) return "—";
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
};

const chartDateRangeLabel = computed(
  () =>
    `${formatDay(chartDateRange.value.start)} - ${formatDay(chartDateRange.value.end)}`,
);

const hasSeries = computed(() => onpageTrend.value.trend.length > 0);

/* ── Core Web Vitals ─────────────────────────────────────────────────────── */

type CwvRow = {
  url: string;
  lcp: number | null;
  lcpStatus: CwvStatus | null;
  inp: number | null;
  inpStatus: CwvStatus | null;
  cls: number | null;
  clsStatus: CwvStatus | null;
};

const { data: cwv } = await useAsyncData(
  `onpage-cwv:${projectId}`,
  () =>
    $fetch<{ cwvData: CwvRow[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/cwv`,
      fetchOptions,
    ),
  { default: () => ({ cwvData: [] as CwvRow[] }) },
);

/** 75th percentile, nearest-rank — the definition Core Web Vitals uses. */
const p75 = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.ceil(sorted.length * 0.75) - 1,
  );
  return sorted[Math.max(0, index)] ?? null;
};

/** Unmeasured metrics are null, and must stay out of both the p75 and the
 *  distribution — counting them would put a page with no reading into the
 *  "good" bucket. */
const measured = (values: (number | null)[]) =>
  values.filter((value): value is number => value !== null);
const measuredStatuses = (values: (CwvStatus | null)[]) =>
  values.filter((value): value is CwvStatus => value !== null);

const cwvMetrics = computed(() => {
  const rows = cwv.value.cwvData;
  if (rows.length === 0) return [];

  const build = (
    name: string,
    unit: string,
    value: number | null,
    digits: number,
    statuses: CwvStatus[],
  ) => ({
    name,
    unit,
    value: value === null ? "—" : value.toFixed(digits),
    status:
      statuses.find((status) => status === "poor") ??
      statuses.find((status) => status === "needs-improvement") ??
      (statuses.length ? ("good" as CwvStatus) : null),
    good: statuses.filter((status) => status === "good").length,
    needsImprovement: statuses.filter(
      (status) => status === "needs-improvement",
    ).length,
    poor: statuses.filter((status) => status === "poor").length,
  });

  return [
    build(
      "LCP",
      "s",
      p75(measured(rows.map((row) => row.lcp))),
      1,
      measuredStatuses(rows.map((row) => row.lcpStatus)),
    ),
    build(
      "INP",
      "ms",
      p75(measured(rows.map((row) => row.inp))),
      0,
      measuredStatuses(rows.map((row) => row.inpStatus)),
    ),
    build(
      "CLS",
      "",
      p75(measured(rows.map((row) => row.cls))),
      2,
      measuredStatuses(rows.map((row) => row.clsStatus)),
    ),
  ];
});

const sitemapRows = computed(() => {
  const summary = onpageTrend.value.summary;
  if (!summary) return [];

  const total = summary.sitemapCovered + summary.sitemapMissing;
  if (total === 0) return [];

  return [
    {
      label: "gedeckt",
      value: formatInt(summary.sitemapCovered),
      pct: (summary.sitemapCovered / total) * 100,
      color: "#4ade80",
    },
    {
      label: "fehlt",
      value: formatInt(summary.sitemapMissing),
      pct: (summary.sitemapMissing / total) * 100,
      color: "#fbbf24",
    },
    {
      label: "verwaist",
      value: formatInt(summary.sitemapOrphaned),
      pct: (summary.sitemapOrphaned / total) * 100,
      color: "#f87171",
    },
  ];
});

/* ── Problem pages and page groups ───────────────────────────────────────── */

type TechnicalPage = {
  id: string;
  url: string;
  title: string | null;
  statusCode: number | null;
  lifecycleState: "existing" | "pending" | "virtual";
  cwvStatus: CwvStatus | null;
  inSitemap: boolean;
};

const { data: technical } = await useAsyncData(
  `onpage-technical:${projectId}`,
  () =>
    $fetch<{ pages: TechnicalPage[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/technical`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] as TechnicalPage[] }) },
);

type ProblemTab = "all" | "http" | "cwv" | "sitemap";
const problemTab = ref<ProblemTab>("all");
const problemTabs: { key: ProblemTab; label: string }[] = [
  { key: "all", label: "Alle Probleme" },
  { key: "http", label: "HTTP-Fehler" },
  { key: "cwv", label: "Core Web Vitals" },
  { key: "sitemap", label: "Sitemap" },
];

const tabClass = (active: boolean) => [
  "border-b-2 px-4 py-3 text-sm font-medium transition-colors",
  active
    ? "border-primary text-foreground"
    : "border-transparent text-muted-foreground hover:text-foreground",
];

const hasHttpProblem = (page: TechnicalPage) =>
  page.statusCode !== null && page.statusCode >= 400;
const hasCwvProblem = (page: TechnicalPage) =>
  page.cwvStatus === "poor" || page.cwvStatus === "needs-improvement";
const hasSitemapProblem = (page: TechnicalPage) => !page.inSitemap;

const problemColumns = [
  { key: "page", label: "Seite" },
  { key: "statusCode", label: "HTTP", align: "right" as const },
  { key: "lifecycle", label: "Status", align: "center" as const },
  { key: "cwv", label: "Core Web Vitals", align: "center" as const },
  { key: "sitemap", label: "Sitemap", align: "center" as const },
];

const problemRows = computed<DataRow[]>(() => {
  const matches = (page: TechnicalPage) => {
    if (problemTab.value === "http") return hasHttpProblem(page);
    if (problemTab.value === "cwv") return hasCwvProblem(page);
    if (problemTab.value === "sitemap") return hasSitemapProblem(page);
    return (
      hasHttpProblem(page) || hasCwvProblem(page) || hasSitemapProblem(page)
    );
  };

  // Worst first: HTTP errors, then poor CWV, then everything else.
  const weight = (page: TechnicalPage) =>
    (hasHttpProblem(page) ? 4 : 0) +
    (page.cwvStatus === "poor" ? 2 : 0) +
    (hasCwvProblem(page) ? 1 : 0);

  return technical.value.pages
    .filter(matches)
    .sort((a, b) => weight(b) - weight(a) || a.url.localeCompare(b.url))
    .slice(0, 12)
    .map((page) => ({
      id: page.id,
      page: displayUrl(page.url),
      statusCode: page.statusCode ?? "—",
      lifecycle: page.lifecycleState,
      cwv: page.cwvStatus ?? "",
      sitemap: page.inSitemap ? "gedeckt" : "fehlt",
      to: localePath(projectPagePath(projectId, page)),
    }));
});

const lifecycleLabels: Record<TechnicalPage["lifecycleState"], string> = {
  existing: "Live",
  pending: "Ausstehend",
  virtual: "Nicht erreichbar",
};

const { data: groupsData } = await useAsyncData(
  computed(() => `onpage-page-groups:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<PageGroupListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-groups?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }), watch: [filterQueryString] },
);

const groupColumns = [
  { key: "name", label: "Gruppe" },
  { key: "pages", label: "Seiten", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
];

const groupRows = computed<DataRow[]>(() =>
  [...groupsData.value.groups]
    .sort((a, b) => b.matchedPageCount - a.matchedPageCount)
    .slice(0, 8)
    .map((group) => ({
      name: group.name,
      pages: group.capped
        ? `≥ ${formatInt(group.matchedPageCount)}`
        : formatInt(group.matchedPageCount),
      clicks: formatInt(group.clicks),
      to: localePath(
        `/project/${projectId}/onpage/pages/groups/${group.id}?${filterQueryString.value}`,
      ),
    })),
);

const crumbs = computed(() => [
  { label: "Übersicht", to: localePath(`/project/${projectId}`) },
  { label: "OnPage" },
]);

const rowDestination = (row: DataRow) => (row.to as string) || undefined;
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="OnPage" :crumbs="crumbs">
      <template #actions>
        <AppPrototypeDateRangeFilter
          label="Zeitraum"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border"
      >
        <AppMetricCard
          v-for="card in lifecycleCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
          :change="card.change"
          :tone="card.tone"
          selectable
          :selected="selectedMetrics.includes(card.key)"
          :accent-color="metricColor(card.key)"
          :aria-busy="metricsPending"
          @toggle="toggleMetric(card.key)"
        />
      </div>

      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-5"
      >
        <AppMetricCard
          v-for="card in httpCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
          :tone="card.tone"
          selectable
          :selected="selectedMetrics.includes(card.key)"
          :accent-color="metricColor(card.key)"
          :aria-busy="metricsPending"
          @toggle="toggleMetric(card.key)"
        />
      </div>

      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3 xl:grid-cols-6"
      >
        <AppMetricCard
          v-for="card in qualityCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
          :unit="card.unit"
          :change="card.change"
          :caption="card.caption"
          :tone="card.tone"
          selectable
          :selected="selectedMetrics.includes(card.key)"
          :accent-color="metricColor(card.key)"
          :aria-busy="metricsPending"
          @toggle="toggleMetric(card.key)"
        />
      </div>

      <div class="prototype-card overflow-hidden">
        <div
          class="flex items-center justify-between border-b border-border px-4 py-3"
        >
          <h2 class="text-sm font-semibold">Verlauf</h2>
          <span class="text-xs text-muted-foreground">{{
            chartDateRangeLabel
          }}</span>
        </div>
        <template v-if="hasSeries">
          <AppChartSeriesLegend
            :metrics="selectedMetrics"
            :trend="onpageTrend.trend"
          />
          <AppPrototypeTrendChart
            :trend="onpageTrend.trend"
            :date-range="chartDateRange"
            :date-range-label="chartDateRangeLabel"
            :selected-metrics="selectedMetrics"
            :model-value="chartScale"
            :show-trend-line="trendLine"
            :annotation-endpoint="`/api/projects/${encodeURIComponent(projectId)}/annotations`"
            @update:model-value="setChartScale"
            @update:show-trend-line="setTrendLine"
          />
        </template>
        <p v-else class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine OnPage-Historie. Der Verlauf beginnt mit dem ersten
          nächtlichen Rollup — für vergangene Tage gibt es keine Messung, die
          hier eine Linie rechtfertigen würde.
        </p>
      </div>

      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Core Web Vitals</h2>
            <NuxtLink
              :to="localePath(`/project/${projectId}/onpage/pages`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Alle Seiten
            </NuxtLink>
          </div>
          <AppCwvDistribution :metrics="cwvMetrics" />
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Sitemap-Abdeckung</h2>
            <NuxtLink
              :to="localePath(`/project/${projectId}/onpage/sitemaps`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Sitemaps
            </NuxtLink>
          </div>
          <AppDistributionBars
            :rows="sitemapRows"
            empty-text="Noch keine Sitemap-Daten."
          />
          <p
            class="px-4 py-3 text-[11px] leading-relaxed text-muted-foreground"
          >
            „verwaist“ = in der Sitemap gelistet, antwortet aber nicht mit HTTP
            2xx.
          </p>
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <div
          class="flex items-center justify-between border-b border-border px-4 py-3"
        >
          <h2 class="text-sm font-semibold">Seiten mit Problemen</h2>
          <NuxtLink
            :to="localePath(`/project/${projectId}/onpage/pages`)"
            class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
          >
            Alle Seiten
          </NuxtLink>
        </div>
        <div class="flex border-b border-border px-2">
          <button
            v-for="tab in problemTabs"
            :key="tab.key"
            type="button"
            :class="tabClass(problemTab === tab.key)"
            @click="problemTab = tab.key"
          >
            {{ tab.label }}
          </button>
        </div>
        <AppPrototypeDataTable
          :columns="problemColumns"
          :rows="problemRows"
          empty-text="Keine Seite mit Problemen — nichts zu tun."
          :row-to="rowDestination"
        >
          <template #cell-lifecycle="{ row }">
            <span class="text-xs text-muted-foreground">{{
              lifecycleLabels[row.lifecycle as TechnicalPage["lifecycleState"]]
            }}</span>
          </template>
          <template #cell-cwv="{ row }">
            <AppCwvBadge v-if="row.cwv" :status="row.cwv as CwvStatus" />
            <span v-else class="text-xs text-muted-foreground">—</span>
          </template>
          <template #cell-sitemap="{ row }">
            <span
              class="text-xs"
              :class="
                row.sitemap === 'gedeckt'
                  ? 'text-muted-foreground'
                  : 'text-warning'
              "
              >{{ row.sitemap }}</span
            >
          </template>
        </AppPrototypeDataTable>
      </div>

      <div class="prototype-card overflow-hidden">
        <div
          class="flex items-center justify-between border-b border-border px-4 py-3"
        >
          <h2 class="text-sm font-semibold">Seitengruppen</h2>
          <NuxtLink
            :to="localePath(`/project/${projectId}/onpage/pages/groups`)"
            class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
          >
            Alle Gruppen
          </NuxtLink>
        </div>
        <AppPrototypeDataTable
          :columns="groupColumns"
          :rows="groupRows"
          empty-text="Noch keine Seitengruppen."
          :row-to="rowDestination"
        />
      </div>
    </section>
  </div>
</template>
