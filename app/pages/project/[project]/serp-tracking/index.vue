<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { displayUrl, formatInt } from "~/utils/prototype-format";
import { normalizePageUrl, projectPagePath } from "~/utils/project-page-paths";
import { SERP_FEATURE_LABELS } from "~/utils/serp-feature-labels";
import type {
  SerpFeatureFlag,
  SerpRankBuckets,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import {
  getPerformanceMetricDefinition,
  PROJECT_SERP_OVERVIEW_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_TREND_LINE_PROPERTY_KEY,
  type PerformanceChartMetric,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";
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

type DataRow = Record<string, TableCellValue>;

definePageMeta({ middleware: "auth", layout: "app", title: "SERP Tracking" });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

// Same date-range/compare contract as every other board. searchType, country
// and device are part of the shared filter shape but the SERP pipeline has no
// such dimension, so they are normalized away and kept out of the URL rather
// than rendered as controls that would do nothing.
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

function updateFilters(partial: Partial<ProjectPerformanceFilters>) {
  const query = projectPerformanceFiltersToQuery({
    ...performanceFilters.value,
    ...partial,
    searchType: DEFAULT_PROJECT_PERFORMANCE_FILTERS.searchType,
    country: DEFAULT_PROJECT_PERFORMANCE_FILTERS.country,
    device: DEFAULT_PROJECT_PERFORMANCE_FILTERS.device,
  });

  router.replace({
    query: {
      startDate: query.startDate,
      endDate: query.endDate,
      compare: query.compare,
    },
  });
}

const serpDateFilters = computed(() => ({
  startDate: performanceFilters.value.startDate,
  endDate: performanceFilters.value.endDate,
  compare: performanceFilters.value.compare,
}));

const { data: rankingsData, refresh: refreshRankings } =
  useKeywordRankings(projectId);
const { data: trendData } = useSerpTrend(projectId, serpDateFilters);

// New keywords change the monthly forecast as well as the rankings.
async function onKeywordsTracked() {
  await Promise.all([
    refreshRankings(),
    refreshNuxtData(serpCostForecastKey(projectId)),
  ]);
}

type CompetitorBoardRow = {
  domain: string;
  label: string | null;
  own: boolean;
  visibility: number;
  visibilityDelta: number | null;
};

type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
  change: number | null;
};

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const boardKey = computed(() => {
  const f = performanceFilters.value;
  return `serp-overview-board:${projectId}:${f.startDate}:${f.endDate}:${f.compare}`;
});

const [{ data: board }, { data: groupsData }] = await Promise.all([
  useAsyncData(
    boardKey,
    () =>
      $fetch<{ ranking: CompetitorBoardRow[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/competitors/board`,
        { ...fetchOptions, query: performanceFilters.value },
      ),
    {
      default: () => ({ ranking: [] as CompetitorBoardRow[] }),
      watch: [performanceFilters],
    },
  ),
  useAsyncData(
    `tracked-keyword-groups:${projectId}`,
    () =>
      $fetch<{ groups: TrackedKeywordGroupDto[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
        fetchOptions,
      ),
    { default: () => ({ groups: [] as TrackedKeywordGroupDto[] }) },
  ),
]);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.overview.title") },
]);

/* ── KPI tiles drive the chart, exactly as on the other boards ───────────── */

const summaryCards = useSerpKpiCards(
  () => rankingsData.value.summary,
  () => trendData.value,
);

const {
  selectedMetrics: selectedChartMetrics,
  pending: metricsPending,
  toggleMetric: toggleChartMetric,
  chartScale,
  setChartScale,
  trendLine,
  setTrendLine,
} = useChartMetricPreferences(
  {
    selectedMetrics: PROJECT_SERP_OVERVIEW_SELECTED_METRICS_PROPERTY_KEY,
    chartScale: PROJECT_SERP_OVERVIEW_CHART_SCALE_PROPERTY_KEY,
    trendLine: PROJECT_SERP_OVERVIEW_TREND_LINE_PROPERTY_KEY,
  },
  { metrics: ["serpPosition", "visibilityScore"] },
);

const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;

const chartTrend = computed<PerformanceTrendPoint[]>(() =>
  trendData.value.trend.map((point) => ({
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
  })),
);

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

const chartDateRangeLabel = computed(() => {
  const { start, end } = chartDateRange.value;
  const from = formatDay(start);
  const to = formatDay(end);
  return from === "—" || to === "—" ? "" : `${from} - ${to}`;
});

/* ── Rank distribution: latest measured day, not a window average ────────── */

const BUCKET_COLORS: Record<keyof SerpRankBuckets, string> = {
  top1: "#34a853",
  top2to3: "#1e8e3e",
  top4to10: "#66bb6a",
  top11to20: "#c0ca33",
  top21to50: "#f29900",
  top51to100: "#ff7043",
  unranked: "#78909c",
};

const rankBucketRows = computed(() => {
  const buckets = trendData.value.latestDay.rankBuckets;
  const total = Object.values(buckets).reduce((sum, count) => sum + count, 0);

  if (total === 0) return [];

  return (Object.keys(BUCKET_COLORS) as (keyof SerpRankBuckets)[]).map(
    (bucket) => ({
      label: t(`serp.overview.buckets.${bucket}`),
      value: formatInt(buckets[bucket]),
      pct: (buckets[bucket] / total) * 100,
      color: BUCKET_COLORS[bucket],
    }),
  );
});

const latestDayLabel = computed(() =>
  trendData.value.latestDay.measuredOn
    ? t("serp.overview.rankBucketsAsOf", {
        date: formatDay(trendData.value.latestDay.measuredOn),
      })
    : "",
);

/* ── Competitor visibility ───────────────────────────────────────────────── */

const competitorRows = computed(() =>
  [...board.value.ranking]
    .sort((a, b) => b.visibility - a.visibility)
    .slice(0, 8)
    .map((row) => ({
      label: row.label ?? row.domain,
      value: row.visibility.toFixed(1),
      pct: row.visibility,
      // The own domain wears the own-data blue so it is findable in the list;
      // every competitor stays neutral grey rather than picking up a hue that
      // would imply a category.
      color: row.own ? "var(--blue)" : "var(--grey-series)",
    })),
);

/* ── Trend cards: top / up / down for keywords, pages and groups ─────────── */

type TrendTab = "top" | "up" | "down";
const trendTabs: Array<{ key: TrendTab; label: string }> = [
  { key: "top", label: t("serp.rankings.trend.tabTop") },
  { key: "up", label: t("serp.rankings.trend.tabUp") },
  { key: "down", label: t("serp.rankings.trend.tabDown") },
];
const trendTabClass = (active: boolean) => [
  "border-b-2 px-4 py-3 text-sm font-medium transition-colors",
  active
    ? "border-primary text-foreground"
    : "border-transparent text-muted-foreground hover:text-foreground",
];
const rowDestination = (row: DataRow) =>
  typeof row.to === "string" ? row.to : undefined;

function pickTrendRows<
  T extends { change: number | null; position: number | null },
>(rows: readonly T[], tab: TrendTab, limit: number): T[] {
  if (tab === "up") {
    return [...rows]
      .filter((r) => (r.change ?? 0) > 0)
      .sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
      .slice(0, limit);
  }
  if (tab === "down") {
    return [...rows]
      .filter((r) => (r.change ?? 0) < 0)
      .sort((a, b) => (a.change ?? 0) - (b.change ?? 0))
      .slice(0, limit);
  }
  // "top" = best (lowest) current position first, unranked keywords last.
  return [...rows]
    .sort((a, b) => {
      if (a.position === null && b.position === null) return 0;
      if (a.position === null) return 1;
      if (b.position === null) return -1;
      return a.position - b.position;
    })
    .slice(0, limit);
}

function trendEmptyText(
  kind: "keywords" | "pages" | "groups",
  tab: TrendTab,
  hasRows: boolean,
) {
  if (!hasRows || tab === "top") return t(`serp.rankings.trend.${kind}Empty`);
  return t(`serp.rankings.trend.${kind}Empty${tab === "up" ? "Up" : "Down"}`);
}

// Keywords
const activeKeywordTrendTab = ref<TrendTab>("top");
const keywordTrendColumns = [
  { key: "keyword", label: t("serp.rankings.columns.keyword") },
  {
    key: "change",
    label: t("serp.rankings.trend.columns.change"),
    align: "right" as const,
  },
  {
    key: "position",
    label: t("serp.rankings.trend.columns.position"),
    align: "right" as const,
  },
  {
    key: "volume",
    label: t("serp.rankings.trend.columns.volume"),
    align: "right" as const,
  },
];
const keywordTrendRows = computed<DataRow[]>(() =>
  pickTrendRows(
    rankingsData.value.keywords.map((k) => ({
      id: k.id,
      keyword: k.keyword,
      change: k.change,
      position: k.pending ? null : k.position,
      volume: k.searchVolume,
    })),
    activeKeywordTrendTab.value,
    6,
  ).map((row) => ({
    keyword: row.keyword,
    // `change` is positive-is-better on this DTO; RankDeltaCell renders it with
    // that same convention, so it must NOT be re-inverted here.
    change: row.change ?? 0,
    position: row.position ?? "—",
    volume: formatInt(row.volume ?? 0),
    to: localePath(
      `/project/${projectId}/serp-tracking/rankings/${encodeURIComponent(row.id)}`,
    ),
  })),
);

// Pages, rolled up client-side from tracked keywords by the URL that actually
// ranks today. Not the configured target page: that field is intent ("this page
// should rank") and is usually unset, while rankingUrl is what the SERP
// measured — the same basis trend.ts uses for the pagesTop3/pagesTop10 KPIs.
type PageTrendAgg = {
  id: string | null;
  url: string;
  title: string | null;
  keywordCount: number;
  position: number | null;
  change: number | null;
};
const average = (values: number[]) =>
  values.length > 0
    ? Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10
    : null;
const pageTrendAggregates = computed<PageTrendAgg[]>(() => {
  // Grouped by the server-resolved page (canonical, www/slash-tolerant), so URL
  // variants of one page roll up into one row carrying its title and link.
  const byPage = new Map<string, TrackedKeywordDto[]>();
  for (const k of rankingsData.value.keywords) {
    if (!k.rankingUrl) continue;
    const key = k.rankingPage?.id ?? normalizePageUrl(k.rankingUrl);
    const list = byPage.get(key) ?? [];
    list.push(k);
    byPage.set(key, list);
  }
  return [...byPage.values()].map((members) => {
    const first = members[0]!;
    const page = first.rankingPage;
    return {
      id: page?.id ?? null,
      url: page?.url ?? first.rankingUrl!,
      // No page row at all (never discovered): the SERP result title still
      // names the page better than its URL.
      title:
        page?.title ??
        members.find((m) => m.rankingTitle)?.rankingTitle ??
        null,
      keywordCount: members.length,
      position: average(
        members
          .map((m) => (m.pending ? null : m.position))
          .filter((p): p is number => typeof p === "number"),
      ),
      change: average(
        members
          .map((m) => m.change)
          .filter((c): c is number => typeof c === "number"),
      ),
    };
  });
});
const activePageTrendTab = ref<TrendTab>("top");
const pageTrendColumns = [
  { key: "page", label: t("serp.rankings.trend.columns.page") },
  {
    key: "change",
    label: t("serp.rankings.trend.columns.change"),
    align: "right" as const,
  },
  {
    key: "position",
    label: t("serp.rankings.trend.columns.position"),
    align: "right" as const,
  },
  {
    key: "keywordCount",
    label: t("serp.rankings.trend.columns.keywordCount"),
    align: "right" as const,
  },
];
const pageTrendRows = computed(() =>
  pickTrendRows(pageTrendAggregates.value, activePageTrendTab.value, 6).map(
    (row) => ({
      page: row.title ?? displayUrl(row.url),
      change: row.change,
      position: row.position ?? "—",
      keywordCount: formatInt(row.keywordCount),
      ...(row.id
        ? {
            to: localePath(
              projectPagePath(projectId, { id: row.id, url: row.url }),
            ),
          }
        : {}),
    }),
  ),
);

// Keyword groups
const activeGroupTrendTab = ref<TrendTab>("top");
const groupTrendColumns = [
  { key: "name", label: t("serp.rankings.trend.columns.name") },
  {
    key: "change",
    label: t("serp.rankings.trend.columns.change"),
    align: "right" as const,
  },
  {
    key: "position",
    label: t("serp.rankings.trend.columns.position"),
    align: "right" as const,
  },
  {
    key: "keywordCount",
    label: t("serp.rankings.trend.columns.keywordCount"),
    align: "right" as const,
  },
];
const groupTrendRows = computed(() =>
  pickTrendRows(
    groupsData.value.groups.map((g) => ({
      id: g.id,
      name: g.name,
      change: g.change,
      position: g.avgPosition,
      keywordCount: g.keywordCount,
    })),
    activeGroupTrendTab.value,
    8,
  ).map((row) => ({
    name: row.name,
    change: row.change,
    position: row.position ?? "—",
    keywordCount: formatInt(row.keywordCount),
    to: localePath(
      `/project/${projectId}/serp-tracking/keywords/groups/${row.id}`,
    ),
  })),
);

/* ── SERP features ───────────────────────────────────────────────────────── */

const featureTiles = computed(() => {
  const counts = trendData.value.latestDay.featureCounts;
  const tracked = rankingsData.value.summary.trackedCount;

  return (Object.entries(counts) as [SerpFeatureFlag, number][])
    .filter(([, count]) => count > 0)
    .sort(([, a], [, b]) => b - a)
    .map(([feature, count]) => ({
      key: feature,
      label: SERP_FEATURE_LABELS[feature],
      value: formatInt(count),
      caption:
        tracked > 0
          ? t("serp.overview.featuresShare", {
              share: Math.round((count / tracked) * 100),
            })
          : undefined,
    }));
});

const hasTrackedKeywords = computed(
  () => rankingsData.value.summary.trackedCount > 0,
);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="t('serp.overview.title')"
      eyebrow="SERP TRACKING"
      :crumbs="crumbs"
    >
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="t('serp.rankings.dateRangeLabel')"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
        <AppTrackKeywordDialog
          :project-id="projectId"
          @tracked="onKeywordsTracked"
        />
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-4">
      <AppEmptyState
        v-if="!hasTrackedKeywords"
        icon="lucide:search"
        :title="t('serp.rankings.emptyStateTitle')"
        :description="t('serp.rankings.empty')"
      />

      <template v-else>
        <AppSerpCostForecast :project-id="projectId" />

        <div
          class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3 lg:grid-cols-5"
        >
          <AppMetricCard
            v-for="card in summaryCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
            :caption="card.caption"
            :info="card.info"
            :selectable="card.metric !== null"
            :selected="
              card.metric !== null && selectedChartMetrics.includes(card.metric)
            "
            :accent-color="card.metric ? metricColor(card.metric) : undefined"
            :aria-busy="metricsPending"
            @toggle="toggleChartMetric(card.metric)"
          />
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">
              {{ t("serp.overview.chartTitle") }}
            </h2>
            <span class="text-xs text-muted-foreground">{{
              chartDateRangeLabel
            }}</span>
          </div>
          <AppChartSeriesLegend
            :metrics="selectedChartMetrics"
            :trend="chartTrend"
            :note="t('serp.overview.chartAxisNote')"
          />
          <AppPrototypeTrendChart
            :trend="chartTrend"
            :date-range="chartDateRange"
            :date-range-label="chartDateRangeLabel"
            :selected-metrics="selectedChartMetrics"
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
              <h2 class="text-sm font-semibold">
                {{ t("serp.rankings.trend.keywordsTitle") }}
              </h2>
              <NuxtLink
                :to="localePath(`/project/${projectId}/serp-tracking/keywords`)"
                class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
              >
                {{ t("serp.rankings.trend.moreLink") }}
              </NuxtLink>
            </div>
            <div class="flex border-b border-border px-2">
              <button
                v-for="tab in trendTabs"
                :key="`keyword-${tab.key}`"
                type="button"
                :class="trendTabClass(activeKeywordTrendTab === tab.key)"
                @click="activeKeywordTrendTab = tab.key"
              >
                {{ tab.label }}
              </button>
            </div>
            <AppPrototypeDataTable
              :columns="keywordTrendColumns"
              :rows="keywordTrendRows"
              :row-to="rowDestination"
              :empty-text="
                trendEmptyText(
                  'keywords',
                  activeKeywordTrendTab,
                  rankingsData.keywords.length > 0,
                )
              "
            >
              <template #cell-change="{ row }">
                <AppRankDeltaCell :change="Number(row.change)" />
              </template>
            </AppPrototypeDataTable>
          </div>

          <div class="prototype-card overflow-hidden">
            <div
              class="flex items-center justify-between border-b border-border px-4 py-3"
            >
              <h2 class="text-sm font-semibold">
                {{ t("serp.rankings.trend.pagesTitle") }}
              </h2>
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
              :rows="pageTrendRows"
              :row-to="rowDestination"
              :empty-text="
                trendEmptyText(
                  'pages',
                  activePageTrendTab,
                  pageTrendAggregates.length > 0,
                )
              "
            >
              <template #cell-change="{ row }">
                <AppRankDeltaCell :change="row.change as number" />
              </template>
            </AppPrototypeDataTable>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div class="prototype-card overflow-hidden">
            <div
              class="flex items-center justify-between border-b border-border px-4 py-3"
            >
              <h2 class="text-sm font-semibold">
                {{ t("serp.overview.rankBucketsTitle") }}
              </h2>
              <span class="text-xs text-muted-foreground">{{
                latestDayLabel
              }}</span>
            </div>
            <AppDistributionBars
              :rows="rankBucketRows"
              :empty-text="t('serp.overview.rankBucketsEmpty')"
            />
          </div>

          <div class="prototype-card overflow-hidden">
            <div
              class="flex items-center justify-between border-b border-border px-4 py-3"
            >
              <h2 class="text-sm font-semibold">
                {{ t("serp.overview.competitorsTitle") }}
              </h2>
              <NuxtLink
                :to="
                  localePath(`/project/${projectId}/serp-tracking/competitors`)
                "
                class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
              >
                {{ t("serp.overview.competitorsLink") }}
              </NuxtLink>
            </div>
            <AppDistributionBars
              :rows="competitorRows"
              :empty-text="t('serp.overview.competitorsEmpty')"
            />
          </div>
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">
              {{ t("serp.rankings.trend.groupsTitle") }}
            </h2>
            <NuxtLink
              :to="
                localePath(
                  `/project/${projectId}/serp-tracking/keywords/groups`,
                )
              "
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              {{ t("serp.rankings.trend.moreLink") }}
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
            :rows="groupTrendRows"
            :row-to="rowDestination"
            :empty-text="
              trendEmptyText(
                'groups',
                activeGroupTrendTab,
                groupsData.groups.length > 0,
              )
            "
          >
            <template #cell-change="{ row }">
              <AppRankDeltaCell :change="row.change as number" />
            </template>
          </AppPrototypeDataTable>
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">
              {{ t("serp.overview.featuresTitle") }}
            </h2>
            <span class="text-xs text-muted-foreground">
              {{
                t("serp.overview.featuresNote", {
                  date: formatDay(trendData.latestDay.measuredOn),
                })
              }}
            </span>
          </div>
          <div
            v-if="featureTiles.length"
            class="grid grid-cols-2 gap-px bg-border md:grid-cols-3 lg:grid-cols-6"
          >
            <AppMetricCard
              v-for="tile in featureTiles"
              :key="tile.key"
              :label="tile.label"
              :value="tile.value"
              :caption="tile.caption"
            />
          </div>
          <p v-else class="px-4 py-4 text-sm text-muted-foreground">
            {{ t("serp.overview.featuresEmpty") }}
          </p>
        </div>
      </template>
    </section>
  </div>
</template>
