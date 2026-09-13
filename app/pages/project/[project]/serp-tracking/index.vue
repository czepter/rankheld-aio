<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { formatInt } from "~/utils/prototype-format";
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

const { data: rankingsData } = useKeywordRankings(projectId);
const { data: trendData } = useSerpTrend(projectId, serpDateFilters);

type CompetitorBoardRow = {
  domain: string;
  label: string | null;
  own: boolean;
  visibility: number;
  visibilityDelta: number | null;
};

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const boardKey = computed(() => {
  const f = performanceFilters.value;
  return `serp-overview-board:${projectId}:${f.startDate}:${f.endDate}:${f.compare}`;
});

const { data: board } = await useAsyncData(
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
);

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
    rankingCount: point.rankingCount,
    keywordsTop1: point.top1,
    keywordsTop3: point.top3,
    keywordsTop10: point.top10,
    pagesTop3: point.pagesTop3,
    pagesTop10: point.pagesTop10,
    visibilityScore: point.visibilityScore,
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
      // The own domain wears the brand accent so it is findable in the list;
      // every competitor stays neutral grey rather than picking up a hue that
      // would imply a category.
      color: row.own ? "#faff69" : "#78909c",
    })),
);

/* ── Winners and losers ──────────────────────────────────────────────────── */

const keywordPath = (keyword: TrackedKeywordDto) =>
  localePath(
    `/project/${projectId}/serp-tracking/rankings/${encodeURIComponent(keyword.id)}`,
  );

const moverColumns = [
  { key: "keyword", label: t("serp.rankings.columns.keyword") },
  {
    key: "change",
    label: t("serp.rankings.trend.columns.change"),
    align: "right" as const,
  },
  {
    key: "position",
    label: t("serp.rankings.columns.position"),
    align: "right" as const,
  },
  {
    key: "volume",
    label: t("serp.rankings.trend.columns.volume"),
    align: "right" as const,
  },
];

const moverRow = (keyword: TrackedKeywordDto): DataRow => ({
  id: keyword.id,
  keyword: keyword.keyword,
  // `change` is positive-is-better on this DTO; RankDeltaCell renders it with
  // that same convention, so it must NOT be re-inverted here.
  change: keyword.change ?? 0,
  position: keyword.position ?? "—",
  volume: formatInt(keyword.searchVolume ?? 0),
  to: keywordPath(keyword),
});

const movers = computed(() => {
  const ranked = rankingsData.value.keywords.filter(
    (keyword) => typeof keyword.change === "number" && keyword.change !== 0,
  );

  return {
    winners: [...ranked]
      .filter((keyword) => (keyword.change ?? 0) > 0)
      .sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
      .slice(0, 6)
      .map(moverRow),
    losers: [...ranked]
      .filter((keyword) => (keyword.change ?? 0) < 0)
      .sort((a, b) => (a.change ?? 0) - (b.change ?? 0))
      .slice(0, 6)
      .map(moverRow),
  };
});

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
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-4">
      <AppEmptyState
        v-if="!hasTrackedKeywords"
        :title="t('serp.rankings.emptyStateTitle')"
        :description="t('serp.rankings.empty')"
      />

      <template v-else>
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

        <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div class="prototype-card overflow-hidden">
            <div class="border-b border-border px-4 py-3">
              <h2 class="text-sm font-semibold">
                {{ t("serp.overview.winnersTitle") }}
              </h2>
            </div>
            <AppPrototypeDataTable
              :columns="moverColumns"
              :rows="movers.winners"
              :empty-text="t('serp.overview.winnersEmpty')"
              :row-to="(row: DataRow) => row.to as string"
            >
              <template #cell-change="{ row }">
                <AppRankDeltaCell :change="Number(row.change)" />
              </template>
            </AppPrototypeDataTable>
          </div>

          <div class="prototype-card overflow-hidden">
            <div class="border-b border-border px-4 py-3">
              <h2 class="text-sm font-semibold">
                {{ t("serp.overview.losersTitle") }}
              </h2>
            </div>
            <AppPrototypeDataTable
              :columns="moverColumns"
              :rows="movers.losers"
              :empty-text="t('serp.overview.losersEmpty')"
              :row-to="(row: DataRow) => row.to as string"
            >
              <template #cell-change="{ row }">
                <AppRankDeltaCell :change="Number(row.change)" />
              </template>
            </AppPrototypeDataTable>
          </div>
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
