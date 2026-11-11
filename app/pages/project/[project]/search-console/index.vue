<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import {
  displayUrl,
  formatInt,
  formatPct,
  formatOptionalPosition,
  formatPosition,
  metricChangeTone,
} from "~/utils/prototype-format";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";
import { projectKeywordGroupPath } from "~~/shared/utils/keyword-group-paths";
import { projectPagePath } from "~/utils/project-page-paths";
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
  PROJECT_SEARCH_CONSOLE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_TREND_LINE_PROPERTY_KEY,
  type PerformanceChartMetric,
} from "~/utils/project-performance-chart";

type DataRow = Record<string, TableCellValue>;

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Search Console",
});

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const projectId = route.params.project as string;

// Zeitraum and Land only. searchType and device exist in the shared filter
// shape but nothing downstream reads them — the GSC tables are dimensioned by
// country, not by device or search type — so rendering them as controls would
// be a switch that does nothing.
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
  });

  return {
    country: query.country,
    startDate: query.startDate,
    endDate: query.endDate,
    compare: query.compare,
  };
};

const normalizedFilterQuery = computed(() => visibleFilterQuery({}));
const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

// The striking-distance view gets country and comparison only, never the
// dates: it has its own 28-day default, and handing it this page's 3-month
// range would make that default unreachable from here.
const strikingDistanceQueryString = computed(() =>
  new URLSearchParams({
    country: normalizedFilterQuery.value.country,
    compare: normalizedFilterQuery.value.compare,
  }).toString(),
);

const updateFilters = (filters: Partial<ProjectPerformanceFilters>) =>
  router.replace({ query: visibleFilterQuery(filters) });

const { project, queries, pages, performanceSummary, overview } =
  await useProjectData(projectId, normalizedFilterQuery);

if (!project.value) {
  throw createError({ statusCode: 404, message: "Project not found" });
}

useHead({ title: () => `Search Console – ${project.value?.name ?? ""}` });

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

/* ── The two diagnosis cards, aggregated server-side ─────────────────────── */

type QueryInsights = {
  positionBuckets: {
    bucket: string;
    queries: number;
    clicks: number;
    impressions: number;
  }[];
  totalQueries: number;
  opportunities: {
    id: string | null;
    query: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    bucketCtr: number;
  }[];
  scannedFrom: string;
};

const emptyInsights = (): QueryInsights => ({
  positionBuckets: [],
  totalQueries: 0,
  opportunities: [],
  scannedFrom: "",
});

const { data: insights } = await useAsyncData(
  computed(() => `query-insights:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<QueryInsights>(
      `/api/projects/${encodeURIComponent(projectId)}/query-insights?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: emptyInsights, watch: [filterQueryString] },
);

const BUCKET_LABELS: Record<string, string> = {
  top3: "Top 3",
  top4to10: "4 – 10",
  top11to20: "11 – 20",
  top21to50: "21 – 50",
  top51plus: "51 +",
};

const BUCKET_COLORS: Record<string, string> = {
  top3: "#34a853",
  top4to10: "#7cb342",
  top11to20: "#c0ca33",
  top21to50: "#f29900",
  top51plus: "#78909c",
};

const positionBucketRows = computed(() => {
  const total = insights.value.totalQueries;
  if (total === 0) return [];

  return insights.value.positionBuckets.map((bucket) => ({
    label: BUCKET_LABELS[bucket.bucket] ?? bucket.bucket,
    value: formatInt(bucket.queries),
    pct: (bucket.queries / total) * 100,
    color: BUCKET_COLORS[bucket.bucket] ?? "#78909c",
  }));
});

const opportunityColumns = [
  { key: "query", label: "Suchanfrage" },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "bucketCtr", label: "Ø CTR im Rang", align: "right" as const },
  { key: "position", label: "Position", align: "right" as const },
];

const opportunityRows = computed<DataRow[]>(() =>
  insights.value.opportunities.map((row) => ({
    query: row.query,
    impressions: formatInt(row.impressions),
    ctr: formatPct(row.ctr * 100),
    bucketCtr: formatPct(row.bucketCtr * 100),
    position: formatPosition(row.position),
    to: row.id
      ? localePath(
          `${projectKeywordQueryPath(projectId, { id: row.id, query: row.query })}?${filterQueryString.value}`,
        )
      : "",
  })),
);

/* ── KPI tiles drive the chart ───────────────────────────────────────────── */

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
    selectedMetrics: PROJECT_SEARCH_CONSOLE_SELECTED_METRICS_PROPERTY_KEY,
    chartScale: PROJECT_SEARCH_CONSOLE_CHART_SCALE_PROPERTY_KEY,
    trendLine: PROJECT_SEARCH_CONSOLE_TREND_LINE_PROPERTY_KEY,
  },
  { metrics: ["clicks", "impressions"] },
);

const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;

const rankingCards = computed(() => {
  const data = overview.value;

  const card = (
    key: string,
    label: string,
    total?: number,
    delta?: number,
  ) => ({
    selectable: true as const,
    key,
    label,
    value: formatInt(total ?? 0),
    change: delta,
    tone: metricChangeTone(delta ?? 0),
  });

  return [
    {
      ...card(
        "keywordsTop1",
        "Keywords Top 1",
        data?.keywordsTop1Total,
        data?.keywordsTop1Delta,
      ),
      info: "Aus Search Console, nicht aus dem SERP-Tracking: gezählt werden Suchanfragen, deren impressionsgewichtete Ø Position im Zeitraum in dieser Spanne liegt.",
    },
    card(
      "keywordsTop3",
      "Keywords Top 3",
      data?.keywordsTop3Total,
      data?.keywordsTop3Delta,
    ),
    card(
      "keywordsTop10",
      "Keywords Top 10",
      data?.keywordsTop10Total,
      data?.keywordsTop10Delta,
    ),
    card(
      "pagesTop10",
      "Seiten Top 10",
      data?.pagesTop10Total,
      data?.pagesTop10Delta,
    ),
    card(
      "newKeywords",
      "Neue Keywords",
      data?.newKeywordsTotal,
      data?.newKeywordsDelta,
    ),
    card("newPages", "Neue Seiten", data?.newPagesTotal, data?.newPagesDelta),
  ];
});

/**
 * The four chart-linked metrics, then the ranking counts.
 *
 * The counts are GSC-derived: Search Console's own impression-weighted
 * positions, not SERP measurements. They used to sit in the SERP Tracking
 * band on the project overview, which is why 800b0dcc took them out of it —
 * a band labelled SERP must show SERP data. They belong here instead, where
 * the whole board is Search Console and the label cannot mislead. Until now
 * the API computed them and nothing rendered them.
 *
 * Every card toggles a chart series: the trend already carries a per-day
 * value for each of these, so the chart can draw them like any other metric.
 */
const metricCards = computed(() => [
  {
    selectable: true,
    key: "clicks" as const,
    label: "Klicks",
    value: formatInt(performanceSummary.value.clicks),
    change: performanceSummary.value.clicksDelta,
    tone: metricChangeTone(performanceSummary.value.clicksDelta),
  },
  {
    selectable: true,
    key: "impressions" as const,
    label: "Impressionen",
    value: formatInt(performanceSummary.value.impressions),
    change: performanceSummary.value.impressionsDelta,
    tone: metricChangeTone(performanceSummary.value.impressionsDelta),
  },
  {
    selectable: true,
    key: "ctr" as const,
    label: "CTR",
    value: formatPct(performanceSummary.value.ctr),
    change: performanceSummary.value.ctrDelta,
    tone: metricChangeTone(performanceSummary.value.ctrDelta),
  },
  {
    selectable: true,
    key: "position" as const,
    label: "Ø Position",
    value: formatPosition(performanceSummary.value.position),
    change: performanceSummary.value.positionDelta,
    tone: metricChangeTone(performanceSummary.value.positionDelta, {
      lowerIsBetter: true,
    }),
  },
  ...rankingCards.value,
]);

const chartTrend = computed(() => overview.value?.trend ?? []);

const chartDateRange = computed(() => ({
  start: performanceFilters.value.startDate,
  end: performanceFilters.value.endDate,
}));

const dateFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const chartDateRangeLabel = computed(() => {
  const start = new Date(`${chartDateRange.value.start}T00:00:00.000Z`);
  const end = new Date(`${chartDateRange.value.end}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";
  return `${dateFormatter.format(start)} - ${dateFormatter.format(end)}`;
});

/* ── Detail tables ───────────────────────────────────────────────────────── */

type QueryTab = "top" | "up" | "down";
/** The endpoint says how far back the opportunity scan reached. The card
 *  claimed a finding without ever saying which window it looked at. */
const scannedFromLabel = computed(() => {
  const from = insights.value?.scannedFrom;
  if (!from) return "";

  const parsed = new Date(`${from}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? "" : dateFormatter.format(parsed);
});

const queryTab = ref<QueryTab>("top");
const tabs: { key: QueryTab; label: string }[] = [
  { key: "top", label: "Top" },
  { key: "up", label: "Gewinner" },
  { key: "down", label: "Verlierer" },
];

const tabClass = (active: boolean) => [
  "border-b-2 px-4 py-3 text-sm font-medium transition-colors",
  active
    ? "border-primary text-foreground"
    : "border-transparent text-muted-foreground hover:text-foreground",
];

const queryColumns = [
  { key: "query", label: "Suchanfrage" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "change", label: "Trend", align: "right" as const },
];

const queryToRow = (query: (typeof queries.value)[number]): DataRow => ({
  query: query.query,
  clicks: formatInt(query.clicks),
  impressions: formatInt(query.impressions),
  ctr: formatPct(query.ctr),
  position: formatOptionalPosition(query.position),
  change: query.change ?? null,
  to: localePath(
    `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
  ),
});

const queryRows = computed<DataRow[]>(() => {
  const all = [...queries.value];

  if (queryTab.value === "up") {
    return all
      .filter((query) => (query.change ?? 0) > 0)
      .sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
      .slice(0, 10)
      .map(queryToRow);
  }

  if (queryTab.value === "down") {
    return all
      .filter((query) => (query.change ?? 0) < 0)
      .sort((a, b) => (a.change ?? 0) - (b.change ?? 0))
      .slice(0, 10)
      .map(queryToRow);
  }

  return all
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 10)
    .map(queryToRow);
});

const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
];

const pageRows = computed<DataRow[]>(() =>
  [...pages.value]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 8)
    .map((page) => ({
      page: displayUrl(page.url),
      clicks: formatInt(page.clicks),
      impressions: formatInt(page.impressions),
      ctr: formatPct(page.ctr),
      to: localePath(
        `${projectPagePath(projectId, page)}?${filterQueryString.value}`,
      ),
    })),
);

/* Moved here from the Overall board: keyword groups are a Search Console
 * entity, and the Overall board had three near-identical trend tables. */
const { data: groupsData } = await useAsyncData(
  computed(
    () => `search-console-groups:${projectId}:${filterQueryString.value}`,
  ),
  () =>
    $fetch<KeywordGroupListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/groups?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }), watch: [filterQueryString] },
);

const groupColumns = [
  { key: "name", label: "Gruppe" },
  { key: "keywords", label: "Keywords", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
];

const groupRows = computed<DataRow[]>(() =>
  [...groupsData.value.groups]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 8)
    .map((group) => ({
      name: group.name,
      keywords: group.capped
        ? `≥ ${formatInt(group.matchedQueryCount)}`
        : formatInt(group.matchedQueryCount),
      clicks: formatInt(group.clicks),
      ctr: formatPct(group.ctr),
      position: formatOptionalPosition(group.position),
      to: localePath(
        `${projectKeywordGroupPath(projectId, group)}?${filterQueryString.value}`,
      ),
    })),
);

const hasGscConnection = computed(
  () =>
    project.value?.status === "verified" || Boolean(project.value?.verifiedAt),
);

const emptyQueryText = computed(() =>
  hasGscConnection.value
    ? "Keine Suchanfragen im ausgewählten Zeitraum."
    : "Keine Suchanfragen gefunden. Verbinde die Google Search Console oder starte einen Sync.",
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Search Console" },
]);

// An empty `to` means the row has no detail page to reach — the data table
// renders it as plain text instead of a dead link.
const rowDestination = (row: DataRow) => (row.to as string) || undefined;
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      title="Search Console"
      eyebrow="SEARCH CONSOLE"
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
          @update:filters="updateFilters"
        />
        <AppPrototypeSelectFilter
          label="Land"
          :model-value="performanceFilters.country"
          :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
          @update:model-value="updateFilters({ country: $event })"
        />
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3 lg:grid-cols-5"
      >
        <AppMetricCard
          v-for="card in metricCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
          :change="card.change"
          :tone="card.tone"
          :info="'info' in card ? card.info : undefined"
          :selectable="card.selectable"
          :selected="
            card.selectable &&
            selectedMetrics.includes(card.key as PerformanceChartMetric)
          "
          :accent-color="
            card.selectable
              ? metricColor(card.key as PerformanceChartMetric)
              : undefined
          "
          :aria-busy="metricsPending"
          @toggle="toggleMetric(card.key as PerformanceChartMetric)"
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
        <AppChartSeriesLegend :metrics="selectedMetrics" :trend="chartTrend" />
        <AppPrototypeTrendChart
          :trend="chartTrend"
          :date-range="chartDateRange"
          :date-range-label="chartDateRangeLabel"
          :selected-metrics="selectedMetrics"
          :model-value="chartScale"
          :show-trend-line="trendLine"
          :annotation-endpoint="`/api/projects/${encodeURIComponent(projectId)}/annotations`"
          @update:model-value="setChartScale"
          @update:show-trend-line="setTrendLine"
        />
      </div>

      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Positionsverteilung</h2>
            <span class="text-xs text-muted-foreground">
              {{ formatInt(insights.totalQueries) }} Suchanfragen mit
              Impressionen
            </span>
          </div>
          <AppDistributionBars
            :rows="positionBucketRows"
            empty-text="Keine Suchanfragen im ausgewählten Zeitraum."
          />
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">
              Chancen: viele Impressionen, schwache CTR
            </h2>
            <span class="text-xs text-muted-foreground">
              gemessen gegen den Rang-Durchschnitt<template
                v-if="scannedFromLabel"
              >
                · Daten ab {{ scannedFromLabel }}</template
              >
            </span>
          </div>
          <AppPrototypeDataTable
            :columns="opportunityColumns"
            :rows="opportunityRows"
            empty-text="Keine Suchanfrage bleibt hinter ihrem Rang zurück."
            :row-to="rowDestination"
          />
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <div
          class="flex items-center justify-between border-b border-border px-4 py-3"
        >
          <h2 class="text-sm font-semibold">Suchanfragen</h2>
          <div class="flex items-center gap-4">
            <NuxtLink
              :to="
                localePath(
                  `/project/${projectId}/search-console/opportunities?${strikingDistanceQueryString}`,
                )
              "
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              {{ $t("opportunities.linkFromOverview") }}
            </NuxtLink>
            <NuxtLink
              :to="
                localePath(
                  `/project/${projectId}/search-console/queries?${filterQueryString}`,
                )
              "
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Alle Suchanfragen
            </NuxtLink>
          </div>
        </div>
        <div class="flex border-b border-border px-2">
          <button
            v-for="tab in tabs"
            :key="tab.key"
            type="button"
            :class="tabClass(queryTab === tab.key)"
            @click="queryTab = tab.key"
          >
            {{ tab.label }}
          </button>
        </div>
        <AppPrototypeDataTable
          :columns="queryColumns"
          :rows="queryRows"
          :empty-text="emptyQueryText"
          :row-to="rowDestination"
        >
          <template #cell-change="{ row }">
            <AppRankDeltaCell :change="row.change as number" />
          </template>
        </AppPrototypeDataTable>
      </div>

      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Seiten</h2>
            <NuxtLink
              :to="
                localePath(
                  `/project/${projectId}/search-console/pages?${filterQueryString}`,
                )
              "
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Alle Seiten
            </NuxtLink>
          </div>
          <AppPrototypeDataTable
            :columns="pageColumns"
            :rows="pageRows"
            empty-text="Keine Seiten im ausgewählten Zeitraum."
            :row-to="rowDestination"
          />
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Keyword-Gruppen</h2>
            <NuxtLink
              :to="
                localePath(
                  `/project/${projectId}/search-console/groups?${filterQueryString}`,
                )
              "
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Alle Gruppen
            </NuxtLink>
          </div>
          <AppPrototypeDataTable
            :columns="groupColumns"
            :rows="groupRows"
            empty-text="Noch keine Keyword-Gruppen."
            :row-to="rowDestination"
          />
        </div>
      </div>
    </section>
  </div>
</template>
