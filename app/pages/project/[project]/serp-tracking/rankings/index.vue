<script setup lang="ts">
import {
  formatInt,
  formatTrendChange,
  metricChangeTone,
} from "~/utils/prototype-format";
import type { SerpFeatureFlag, TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import {
  getPerformanceMetricDefinition,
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

definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Rankings" });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

// Same date-range/compare mechanism as every GSC page (AppPrototypeDateRangeFilter
// + project-performance-filters.ts) — SERP is a daily snapshot rather than a
// summed metric, but that only changes which reducer runs inside the window,
// not how the window is chosen. searchType/country/device are part of the
// shared filter shape but meaningless for SERP, so they're normalized to
// defaults and kept out of this page's visible URL query.
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(route.query as ProjectPerformanceFilterQuery),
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
    query: { startDate: query.startDate, endDate: query.endDate, compare: query.compare },
  });
}
const serpDateFilters = computed(() => ({
  startDate: performanceFilters.value.startDate,
  endDate: performanceFilters.value.endDate,
  compare: performanceFilters.value.compare,
}));

const { data, refresh } = useKeywordRankings(projectId);
const { data: trendData } = useSerpTrend(projectId, serpDateFilters);

type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
  change: number | null;
};

const groupsFetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data: groupsData } = await useAsyncData(
  `tracked-keyword-groups:${projectId}`,
  () =>
    $fetch<{ groups: TrackedKeywordGroupDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      groupsFetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

const search = ref("");

const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  const rows = data.value.keywords;
  return term
    ? rows.filter((k) => k.keyword.toLowerCase().includes(term))
    : rows;
});

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.rankings.title") },
]);

const selectedChartMetrics = ref<PerformanceChartMetric[]>(["position"]);

function toggleChartMetric(metric: PerformanceChartMetric | null) {
  if (metric === null) return;
  selectedChartMetrics.value = selectedChartMetrics.value.includes(metric)
    ? selectedChartMetrics.value.filter((m) => m !== metric)
    : [...selectedChartMetrics.value, metric];
}

const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;

const summaryCards = computed(() => {
  const s = data.value.summary;
  const w = trendData.value.summary;
  const d = trendData.value.deltas;
  return [
    {
      key: "tracked" as const,
      label: t("serp.rankings.kpiTracked"),
      value: formatInt(s.trackedCount),
      metric: null as PerformanceChartMetric | null,
      change: undefined as string | undefined,
      tone: undefined as "default" | "success" | "danger" | "warning" | undefined,
      caption: undefined as string | undefined,
    },
    {
      key: "ranking" as const,
      label: t("serp.rankings.kpiRankingCount"),
      value: formatInt(s.rankingCount),
      metric: "rankingCount" as PerformanceChartMetric,
      change: undefined,
      tone: undefined,
      caption: undefined,
    },
    {
      key: "avg" as const,
      label: t("serp.rankings.kpiAvgPosition"),
      value: w.avgPosition === null ? "—" : w.avgPosition.toFixed(1),
      metric: "position" as PerformanceChartMetric,
      change: formatTrendChange(d.avgPositionDelta),
      tone: metricChangeTone(d.avgPositionDelta ?? undefined, { lowerIsBetter: true }),
      caption: t("serp.rankings.kpiAvgPositionCoverage", {
        ranked: w.rankedCount,
        total: w.trackedCount,
      }),
    },
    {
      key: "top3" as const,
      label: t("serp.rankings.kpiTop3"),
      value: formatInt(s.top3),
      metric: "keywordsTop3" as PerformanceChartMetric,
      change: undefined,
      tone: undefined,
      caption: undefined,
    },
    {
      key: "top10" as const,
      label: t("serp.rankings.kpiTop10"),
      value: formatInt(s.top10),
      metric: "keywordsTop10" as PerformanceChartMetric,
      change: undefined,
      tone: undefined,
      caption: undefined,
    },
    {
      key: "pagesTop3" as const,
      label: t("serp.rankings.kpiPagesTop3"),
      value: formatInt(s.pagesTop3),
      metric: "pagesTop3" as PerformanceChartMetric,
      change: undefined,
      tone: undefined,
      caption: undefined,
    },
    {
      key: "pagesTop10" as const,
      label: t("serp.rankings.kpiPagesTop10"),
      value: formatInt(s.pagesTop10),
      metric: "pagesTop10" as PerformanceChartMetric,
      change: undefined,
      tone: undefined,
      caption: undefined,
    },
    {
      key: "visibility" as const,
      label: t("serp.rankings.kpiVisibility"),
      value: `${w.visibilityScore.toFixed(1)}%`,
      metric: "visibilityScore" as PerformanceChartMetric,
      change: formatTrendChange(d.visibilityScoreDelta),
      tone: metricChangeTone(d.visibilityScoreDelta ?? undefined),
      caption: w.visibilityWeighted
        ? t("serp.rankings.kpiVisibilityWeighted", {
            count: w.visibilityKeywordsWithVolume,
            total: w.trackedCount,
          })
        : t("serp.rankings.kpiVisibilityUnweighted"),
    },
    {
      key: "volatility" as const,
      label: t("serp.rankings.kpiVolatility"),
      value: w.volatility === null ? "—" : w.volatility.toFixed(1),
      metric: null,
      change: undefined,
      tone: undefined,
      caption: t("serp.rankings.kpiVolatilityCaption"),
    },
  ];
});

const chartTrend = computed<PerformanceTrendPoint[]>(() =>
  trendData.value.trend.map((point) => ({
    date: point.date,
    clicks: 0,
    position: point.avgPosition ?? undefined,
    rankingCount: point.rankingCount,
    keywordsTop1: point.top1,
    keywordsTop3: point.top3,
    keywordsTop10: point.top10,
    pagesTop3: point.pagesTop3,
    pagesTop10: point.pagesTop10,
    visibilityScore: point.visibilityScore,
  })),
);

// The selected filter range IS the chart's date range now — no more
// deriving it from whatever data happened to come back (that's what caused
// the chart header to disagree with its own axis).
const chartDateRange = computed(() => ({
  start: performanceFilters.value.startDate,
  end: performanceFilters.value.endDate,
}));

const dateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const chartDateRangeLabel = computed(() => {
  const { start, end } = chartDateRange.value;
  const startDate = new Date(`${start}T00:00:00.000Z`);
  const endDate = new Date(`${end}T00:00:00.000Z`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return "";
  }
  return `${dateLabelFormatter.format(startDate)} - ${dateLabelFormatter.format(endDate)}`;
});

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

function pickTrendRows<T extends { change: number | null; position: number | null }>(
  rows: readonly T[],
  tab: TrendTab,
  limit: number,
): T[] {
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

// Keywords with trend
const activeKeywordTrendTab = ref<TrendTab>("top");
const keywordTrendColumns = [
  { key: "keyword", label: t("serp.rankings.columns.keyword") },
  { key: "change", label: t("serp.rankings.trend.columns.change"), align: "right" as const },
  { key: "position", label: t("serp.rankings.trend.columns.position"), align: "right" as const },
  { key: "volume", label: t("serp.rankings.trend.columns.volume"), align: "right" as const },
];
const keywordTrendRows = computed(() =>
  pickTrendRows(
    data.value.keywords.map((k) => ({
      id: k.id,
      keyword: k.keyword,
      change: k.change,
      position: k.pending ? null : k.position,
      volume: k.searchVolume,
    })),
    activeKeywordTrendTab.value,
    5,
  ).map((row) => ({
    ...row,
    change: formatTrendChange(row.change),
    position: row.position ?? "—",
    volume: formatInt(row.volume ?? 0),
    to: localePath(`/project/${projectId}/serp-tracking/rankings/${row.id}`),
  })),
);
const keywordTrendEmptyText = computed(() => {
  if (data.value.keywords.length === 0) return t("serp.rankings.trend.keywordsEmpty");
  if (activeKeywordTrendTab.value === "up") return t("serp.rankings.trend.keywordsEmptyUp");
  if (activeKeywordTrendTab.value === "down") return t("serp.rankings.trend.keywordsEmptyDown");
  return t("serp.rankings.trend.keywordsEmpty");
});

// Pages with trend (rolled up client-side from tracked keywords by target page)
type PageTrendAgg = {
  url: string;
  keywordCount: number;
  position: number | null;
  change: number | null;
};
const pageTrendAggregates = computed<PageTrendAgg[]>(() => {
  const byUrl = new Map<string, TrackedKeywordDto[]>();
  for (const k of data.value.keywords) {
    if (!k.targetPageUrl) continue;
    const list = byUrl.get(k.targetPageUrl) ?? [];
    list.push(k);
    byUrl.set(k.targetPageUrl, list);
  }
  return [...byUrl.entries()].map(([url, members]) => {
    const positions = members
      .map((m) => (m.pending ? null : m.position))
      .filter((p): p is number => typeof p === "number");
    const changes = members
      .map((m) => m.change)
      .filter((c): c is number => typeof c === "number");
    return {
      url,
      keywordCount: members.length,
      position:
        positions.length > 0
          ? Math.round((positions.reduce((s, p) => s + p, 0) / positions.length) * 10) / 10
          : null,
      change:
        changes.length > 0
          ? Math.round((changes.reduce((s, c) => s + c, 0) / changes.length) * 10) / 10
          : null,
    };
  });
});
const activePageTrendTab = ref<TrendTab>("top");
const pageTrendColumns = [
  { key: "page", label: t("serp.rankings.trend.columns.page") },
  { key: "change", label: t("serp.rankings.trend.columns.change"), align: "right" as const },
  { key: "position", label: t("serp.rankings.trend.columns.position"), align: "right" as const },
  { key: "keywordCount", label: t("serp.rankings.trend.columns.keywordCount"), align: "right" as const },
];
const pageTrendRows = computed(() =>
  pickTrendRows(pageTrendAggregates.value, activePageTrendTab.value, 5).map((row) => ({
    page: row.url.replace(/^https?:\/\//i, ""),
    change: formatTrendChange(row.change),
    position: row.position ?? "—",
    keywordCount: formatInt(row.keywordCount),
  })),
);
const pageTrendEmptyText = computed(() => {
  if (pageTrendAggregates.value.length === 0) return t("serp.rankings.trend.pagesEmpty");
  if (activePageTrendTab.value === "up") return t("serp.rankings.trend.pagesEmptyUp");
  if (activePageTrendTab.value === "down") return t("serp.rankings.trend.pagesEmptyDown");
  return t("serp.rankings.trend.pagesEmpty");
});

// Keyword groups with trend
const activeGroupTrendTab = ref<TrendTab>("top");
const groupTrendColumns = [
  { key: "name", label: t("serp.rankings.trend.columns.name") },
  { key: "change", label: t("serp.rankings.trend.columns.change"), align: "right" as const },
  { key: "position", label: t("serp.rankings.trend.columns.position"), align: "right" as const },
  { key: "keywordCount", label: t("serp.rankings.trend.columns.keywordCount"), align: "right" as const },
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
    ...row,
    change: formatTrendChange(row.change),
    position: row.position ?? "—",
    keywordCount: formatInt(row.keywordCount),
    to: localePath(`/project/${projectId}/serp-tracking/keywords/groups/${row.id}`),
  })),
);
const groupTrendEmptyText = computed(() => {
  if (groupsData.value.groups.length === 0) return t("serp.rankings.trend.groupsEmpty");
  if (activeGroupTrendTab.value === "up") return t("serp.rankings.trend.groupsEmptyUp");
  if (activeGroupTrendTab.value === "down") return t("serp.rankings.trend.groupsEmptyDown");
  return t("serp.rankings.trend.groupsEmpty");
});

// 5 buckets matching the real top-20 fetch depth (DATAFORSEO_SERP_DEPTH),
// respecting `pending` — the old 3-slot version folded rank 11-100 AND
// unranked AND pending keywords all into one "poor" bucket, so an early
// project with nothing yet measured rendered a solid red bar.
const positionBuckets = computed(() => {
  const rows = filtered.value;
  let top3 = 0;
  let top4to10 = 0;
  let top11to20 = 0;
  let unranked = 0;
  let pending = 0;
  for (const k of rows) {
    if (k.pending) {
      pending++;
    } else if (typeof k.position !== "number") {
      unranked++;
    } else if (k.position <= 3) {
      top3++;
    } else if (k.position <= 10) {
      top4to10++;
    } else if (k.position <= 20) {
      top11to20++;
    } else {
      unranked++;
    }
  }
  return { top3, top4to10, top11to20, unranked, pending };
});

const rankingColumns = computed(() => [
  { key: "keyword", label: t("serp.rankings.columns.keyword") },
  { key: "position", label: t("serp.rankings.columns.position"), align: "right" as const },
  { key: "change", label: t("serp.rankings.columns.change"), align: "right" as const },
  { key: "volume", label: t("serp.rankings.columns.volume"), align: "right" as const },
  { key: "rankingUrl", label: t("serp.rankings.columns.rankingUrl") },
  { key: "features", label: t("serp.rankings.columns.features") },
  { key: "device", label: t("serp.rankings.columns.device") },
  { key: "status", label: t("serp.rankings.columns.status") },
]);

function rowFor(k: TrackedKeywordDto) {
  return {
    id: k.id,
    keyword: k.keyword,
    position: k.pending ? "—" : (k.position ?? "—"),
    change: k.change,
    volume: k.searchVolume,
    rankingUrl: k.rankingUrl,
    cannibalizationUrls: k.cannibalizationUrls,
    features: k.features,
    device: k.device === "mobile" ? t("serp.device.mobile") : t("serp.device.desktop"),
    status: k.pending ? t("serp.rankings.pendingStatus") : t("serp.rankings.activeStatus"),
  };
}

const rankingRows = computed(() => filtered.value.map(rowFor));

function rowTo(row: DataRow) {
  return localePath(`/project/${projectId}/serp-tracking/rankings/${row.id as string}`);
}

</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="$t('serp.rankings.title')" :crumbs="crumbs">
      <template #actions>
        <AppPrototypeDateRangeFilter
          :compare="performanceFilters.compare"
          :date-range="{ start: performanceFilters.startDate, end: performanceFilters.endDate }"
          :label="$t('serp.rankings.dateRangeLabel')"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
        <AppTrackKeywordDialog :project-id="projectId" @tracked="refresh" />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <AppEmptyState
        v-if="data.summary.trackedCount === 0"
        icon="lucide:search"
        :title="$t('serp.rankings.emptyStateTitle')"
        :description="$t('serp.rankings.empty')"
      />
      <template v-else>
        <div class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4">
          <AppMetricCard
            v-for="card in summaryCards"
            :key="card.key"
            :label="card.label"
            :value="card.value"
            :change="card.change"
            :tone="card.tone"
            :caption="card.caption"
            :selectable="card.metric !== null"
            :selected="card.metric !== null && selectedChartMetrics.includes(card.metric)"
            :accent-color="card.metric !== null ? metricColor(card.metric) : undefined"
            @toggle="toggleChartMetric(card.metric)"
          />
        </div>

        <AppPrototypeTrendChart
          :trend="chartTrend"
          :date-range="chartDateRange"
          :date-range-label="chartDateRangeLabel"
          :selected-metrics="selectedChartMetrics"
        />

      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div class="prototype-card overflow-hidden">
          <div class="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 class="text-sm font-semibold">{{ $t("serp.rankings.trend.pagesTitle") }}</h2>
            <NuxtLink
              :to="localePath(`/project/${projectId}/serp-tracking/keywords`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              {{ $t("serp.rankings.trend.moreLink") }}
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
            :rows="pageTrendRows"
            :empty-text="pageTrendEmptyText"
          />
        </div>

        <div class="prototype-card overflow-hidden">
          <div class="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 class="text-sm font-semibold">{{ $t("serp.rankings.trend.keywordsTitle") }}</h2>
            <NuxtLink
              :to="localePath(`/project/${projectId}/serp-tracking/keywords`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              {{ $t("serp.rankings.trend.moreLink") }}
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
            :empty-text="keywordTrendEmptyText"
          />
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <div class="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">{{ $t("serp.rankings.trend.groupsTitle") }}</h2>
          <NuxtLink
            :to="localePath(`/project/${projectId}/serp-tracking/keywords/groups`)"
            class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
          >
            {{ $t("serp.rankings.trend.moreLink") }}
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
          :empty-text="groupTrendEmptyText"
        />
      </div>

      <div class="prototype-card p-4">
        <AppPositionBucketBar
          :top3="positionBuckets.top3"
          :top4to10="positionBuckets.top4to10"
          :top11to20="positionBuckets.top11to20"
          :unranked="positionBuckets.unranked"
          :pending="positionBuckets.pending"
        />
      </div>

      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="ranking-search" class="sr-only">{{ $t("serp.rankings.searchPlaceholder") }}</label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="ranking-search"
              v-model="search"
              type="search"
              :placeholder="$t('serp.rankings.searchPlaceholder')"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="rankingColumns"
          :rows="rankingRows"
          :row-to="rowTo"
          :empty-text="$t('serp.rankings.empty')"
        >
          <template #cell-change="{ row }">
            <AppRankDeltaCell :change="(row.change as number | null)" />
          </template>
          <template #cell-volume="{ row }">
            <AppSearchVolumeCell :volume="(row.volume as number | null)" />
          </template>
          <template #cell-rankingUrl="{ row }">
            <div v-if="row.rankingUrl" class="flex items-center gap-1.5 truncate">
              <span class="truncate text-xs text-muted-foreground" :title="(row.rankingUrl as string)">
                {{ (row.rankingUrl as string).replace(/^https?:\/\//i, "") }}
              </span>
              <span
                v-if="(row.cannibalizationUrls as string[]).length > 0"
                class="shrink-0 rounded-full bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
                :title="
                  $t('serp.rankings.cannibalizationTooltip', {
                    url: (row.cannibalizationUrls as string[])[0],
                  })
                "
              >
                {{ $t("serp.rankings.cannibalizationBadge") }}
              </span>
            </div>
            <span v-else class="text-xs text-muted-foreground">—</span>
          </template>
          <template #cell-features="{ row }">
            <div class="flex flex-wrap gap-1">
              <AppSerpFeatureBadge
                v-for="feature in (row.features as SerpFeatureFlag[])"
                :key="feature"
                :feature="feature"
              />
              <span v-if="(row.features as SerpFeatureFlag[]).length === 0" class="text-xs text-muted-foreground">—</span>
            </div>
          </template>
        </AppPrototypeDataTable>
      </div>
      </template>
    </section>
  </div>
</template>
