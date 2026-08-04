<script setup lang="ts">
import {
  formatTrendChange,
  metricChangeTone,
} from "~/utils/prototype-format";
import type { PerformanceTrendPoint } from "~/utils/project-performance-chart";
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";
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

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Detail" });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const keywordId = route.params.keyword as string;

// Same date-range/compare mechanism as the rankings page and every GSC page
// — see rankings/index.vue's comment. Not a second, keyword-only picker.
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

const { detail, history, snapshot, refresh } = useKeywordRankingDetail(
  projectId,
  keywordId,
  serpDateFilters,
);

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data: pageOptions } = await useAsyncData(
  `project-pages-options:${projectId}`,
  () =>
    $fetch<{ pages: { id: string; url: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] }) },
);

const { data: groupsData } = await useAsyncData(
  `tracked-keyword-groups-options:${projectId}`,
  () =>
    $fetch<{ groups: { id: string; name: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

async function onTrackingPatch(patch: Record<string, unknown>) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keywordId)}`,
    { method: "PATCH", body: patch },
  );
  await refresh();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.rankings.title"), to: localePath(`/project/${projectId}/serp-tracking/rankings`) },
  { label: detail.value?.keyword ?? keywordId },
]);

const kpiCards = computed(() => {
  const d = detail.value;
  if (!d) return [];
  return [
    { key: "current", label: t("serp.detail.currentPosition"), value: d.position ?? "—", change: undefined, tone: undefined },
    { key: "best", label: t("serp.detail.bestPosition"), value: d.bestPosition ?? "—", change: undefined, tone: undefined },
    { key: "worst", label: t("serp.detail.worstPosition"), value: d.worstPosition ?? "—", change: undefined, tone: undefined },
    {
      key: "avg",
      label: t("serp.detail.avgPosition"),
      value: d.avgPosition ?? "—",
      change: formatTrendChange(d.avgPositionDelta),
      tone: metricChangeTone(d.avgPositionDelta ?? undefined, { lowerIsBetter: true }),
    },
  ];
});

const chartTrend = computed<PerformanceTrendPoint[]>(() =>
  (history.value?.history ?? []).map((point) => ({
    date: point.date,
    clicks: point.gscClicks ?? 0,
    exactRank: point.exactRank ?? undefined,
  })),
);

// The selected filter range IS the chart's date range — same fix as the
// rankings page, no more deriving it from whatever data came back.
const dateRange = computed(() => ({
  start: performanceFilters.value.startDate,
  end: performanceFilters.value.endDate,
}));

// GSC "Realitäts-Check": GSC averages over a fixed rolling 28 days/devices/
// locations, SERP tracking measures the exact daily rank — they're expected
// to differ. Explains the direction/size of that gap instead of showing two
// bare numbers with no context. Deliberately independent of the page's own
// date-range filter (see detail.ts's getTrackedKeywordDetail doc comment).
const gscComparison = computed(() => {
  const d = detail.value;
  if (!d) return null;
  return {
    gscAvgPosition: d.gscAvgPosition,
    exactRank: d.position,
  };
});

const gscComparisonMessage = computed(() => {
  const c = gscComparison.value;
  if (!c || c.gscAvgPosition === null) return t("serp.detail.gscComparisonNoMatch");
  if (c.exactRank === null) return t("serp.detail.gscComparisonNoMatch");
  const delta = Math.round((c.gscAvgPosition - c.exactRank) * 10) / 10;
  if (delta === 0) return t("serp.detail.gscComparisonDeltaSame");
  return delta > 0
    ? t("serp.detail.gscComparisonDeltaBetter", { delta: Math.abs(delta) })
    : t("serp.detail.gscComparisonDeltaWorse", { delta: Math.abs(delta) });
});

const serpFeatureFlags: SerpFeatureFlag[] = [
  "featured_snippet",
  "people_also_ask",
  "local_pack",
  "map",
  "knowledge_graph",
  "images",
  "video",
  "shopping",
  "top_stories",
  "ai_overview",
  "sitelinks",
];

const detailFeatures = computed(() => detail.value?.features ?? []);

// Ownership comes from the snapshot's per-feature-item breakdown when
// available (feature_items — rows measured before that extraction existed
// have no ownership data, so a present-but-unowned feature there just means
// "unknown", not "not owned"). Falls back to plain presence.
function featureState(flag: SerpFeatureFlag): "owned" | "present" | "absent" {
  if (!detailFeatures.value.includes(flag)) return "absent";
  return snapshot.value?.featureOwnership[flag] ?? "present";
}

const ownedFeatures = computed(() => {
  const s = snapshot.value;
  if (!s) return [];
  const byType = new Map<SerpFeatureFlag, number | null>();
  const needle = s.ownDomain.replace(/^www\./, "").toLowerCase();
  for (const item of s.featureItems) {
    if (s.featureOwnership[item.type] !== "owned") continue;
    const itemDomain = item.domain?.replace(/^www\./, "").toLowerCase() ?? "";
    if (itemDomain === needle || itemDomain.endsWith(`.${needle}`)) {
      byType.set(item.type, item.rank);
    }
  }
  return [...byType.entries()];
});
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="detail?.keyword ?? keywordId" :crumbs="crumbs">
      <template #actions>
        <AppPrototypeDateRangeFilter
          :compare="performanceFilters.compare"
          :date-range="{ start: performanceFilters.startDate, end: performanceFilters.endDate }"
          :label="$t('serp.rankings.dateRangeLabel')"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <div class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4">
        <AppMetricCard
          v-for="card in kpiCards"
          :key="card.key"
          :label="card.label"
          :value="String(card.value)"
          :change="card.change"
          :tone="card.tone"
        />
      </div>

      <div class="prototype-card p-4">
        <AppPrototypeTrendChart
          :trend="chartTrend"
          :date-range="dateRange"
          :selected-metrics="['exactRank']"
        />
      </div>

      <div class="grid gap-4 md:grid-cols-3">
        <AppKeywordTrackingPanel
          v-if="detail"
          :detail="detail"
          :groups="groupsData.groups"
          :pages="pageOptions.pages"
          @patch="onTrackingPatch"
        />

        <div class="prototype-card space-y-2 p-4">
          <h2 class="text-sm font-semibold">{{ $t("serp.detail.gscComparisonTitle") }}</h2>
          <p class="text-xs text-muted-foreground">
            {{ $t("serp.detail.gscComparisonSubtitle") }}
          </p>
          <dl v-if="gscComparison" class="space-y-1 text-sm">
            <div class="flex justify-between">
              <dt class="text-muted-foreground">{{ $t("serp.detail.gscAvgPosition") }}</dt>
              <dd class="font-mono tabular-nums">{{ gscComparison.gscAvgPosition ?? "—" }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-muted-foreground">{{ $t("serp.detail.exactRankLabel") }}</dt>
              <dd class="font-mono tabular-nums">{{ gscComparison.exactRank ?? "—" }}</dd>
            </div>
          </dl>
          <p class="border-t border-border pt-2 text-xs text-muted-foreground">
            {{ gscComparisonMessage }}
          </p>
        </div>

        <div class="prototype-card space-y-2 p-4">
          <h2 class="text-sm font-semibold">{{ $t("serp.detail.snapshotTitle") }}</h2>
          <AppSerpSnapshotList v-if="snapshot" :snapshot="snapshot" />
          <p v-else class="text-xs text-muted-foreground">
            {{ $t("serp.detail.noSnapshot") }}
          </p>
        </div>
      </div>

      <div class="prototype-card space-y-2 p-4">
        <h2 class="text-sm font-semibold">{{ $t("serp.detail.featuresTitle") }}</h2>
        <div class="flex flex-wrap gap-1">
          <AppSerpFeatureBadge
            v-for="flag in serpFeatureFlags"
            :key="flag"
            :feature="flag"
            :ownership="featureState(flag)"
          />
        </div>
        <p v-if="ownedFeatures.length > 0" class="pt-1 text-xs text-muted-foreground">
          {{ $t("serp.detail.ownedFeaturesLabel") }}:
          <span
            v-for="([flag, rank], index) in ownedFeatures"
            :key="flag"
            class="text-foreground"
          >
            <template v-if="index > 0">, </template>
            {{ flag }}<template v-if="rank !== null"> ({{ $t("serp.detail.ownedFeatureRank", { rank }) }})</template>
          </span>
        </p>
      </div>
    </section>
  </div>
</template>
