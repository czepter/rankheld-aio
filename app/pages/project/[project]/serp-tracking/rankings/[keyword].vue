<script setup lang="ts">
import { formatTrendChange, metricChangeTone } from "~/utils/prototype-format";
import {
  getPerformanceMetricDefinition,
  normalizePerformanceChartScale,
  normalizePerformanceMetrics,
  PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  togglePerformanceMetric,
  type PerformanceChartMetric,
  type PerformanceChartScale,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";
import { SERP_FEATURE_LABELS } from "~/utils/serp-feature-labels";
import { serpFoundRateCaption } from "~/utils/serp-found-rate";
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
import { classifyPresence } from "~~/shared/utils/serp-presence";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Keyword-Detail",
});

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const keywordId = route.params.keyword as string;

// Same date-range/compare mechanism as the rankings page and every GSC page
// — see rankings/index.vue's comment. Not a second, keyword-only picker.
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

const trackingDialogOpen = ref(false);

// Same try/catch + errorMessage + role="alert" pattern as
// serp-tracking/keywords/groups/index.vue — a write that fails here must
// not fail silently.
const trackCompetitorError = ref<string | null>(null);

async function onTrackCompetitor(domain: string) {
  trackCompetitorError.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/competitors`, {
      method: "POST",
      body: { domain },
    });
    await refresh();
  } catch {
    trackCompetitorError.value = t("serp.detail.snapshot.trackCompetitorError");
  }
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  {
    label: t("serp.overview.title"),
    to: localePath(`/project/${projectId}/serp-tracking`),
  },
  { label: detail.value?.keyword ?? keywordId },
]);

const extremeDateFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
});

function extremeCaption(isoDate: string | null): string | undefined {
  if (!isoDate) return undefined;
  const parsed = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return t("serp.detail.extremeOnDate", {
    date: extremeDateFormatter.format(parsed),
  });
}

// Sums the per-day GSC-clicks field over the currently selected date range —
// a different window than detail.gscClicks, which is a deliberately fixed
// rolling 28-day figure (see server/services/serp/detail.ts). Defined ahead
// of kpiCards, which reads it, rather than beside chartTrend below.
//
// This undercounts on any fetch cadence slower than daily: `history` has one
// point per SERP measurement, not one per calendar day, so GSC clicks only
// surface on the subset of days that also happen to have a SERP measurement
// — not every day in the range, even though GSC itself reports daily. The
// caption (serp.detail.kpi.gscClicksRangeUnit) is worded to match ("an
// Messtagen" / "on measured days") rather than claiming a full-range total.
// A true full-range total would need a new field on the history endpoint
// (server/services/serp/history.ts) — out of scope here.
const rangeGscClicks = computed(() => {
  const measured = (history.value?.history ?? [])
    .map((point) => point.gscClicks)
    .filter((clicks): clicks is number => clicks !== null);
  if (measured.length === 0) return null;
  return measured.reduce((sum, clicks) => sum + clicks, 0);
});

const kpiCards = computed(() => {
  const d = detail.value;
  if (!d) return [];
  const s = snapshot.value;

  const range =
    d.bestPosition !== null && d.worstPosition !== null
      ? d.worstPosition - d.bestPosition
      : null;

  const competitors = s?.competitors ?? [];
  const present = competitors.filter((c) => c.rank !== null);
  const ahead = present.filter((c) => (c.placesAhead ?? 0) > 0);

  const ownedFeatureCount = s
    ? Object.values(s.featureOwnership).filter((v) => v === "owned").length
    : 0;

  return [
    {
      key: "current",
      label: t("serp.detail.kpi.current"),
      value: d.position ?? "—",
      change: formatTrendChange(d.change),
      // `change` is previous - current (aggregateRankHistory), so it is
      // already signed for improvement — positive = climbed. Same reason
      // RankDeltaCell omits it: lowerIsBetter would flip it a second time
      // and paint a drop from 16 to 20 green.
      tone: metricChangeTone(d.change ?? undefined),
      caption:
        [
          d.gscAvgPosition !== null
            ? t("serp.detail.gscAvgInline", { value: d.gscAvgPosition })
            : null,
          // A block spot is no ranking: the value stays "—" and only the
          // caption says where the domain does show up.
          classifyPresence(
            d.position,
            d.compareSites.latest?.ownPosition ?? null,
          ) === "block"
            ? t("serp.compareSites.inBlock")
            : null,
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      metric: "exactRank" as PerformanceChartMetric,
    },
    {
      key: "avg",
      label: t("serp.detail.kpi.avg"),
      value: d.avgPosition ?? "—",
      change: formatTrendChange(d.avgPositionDelta),
      tone: metricChangeTone(d.avgPositionDelta ?? undefined, {
        lowerIsBetter: true,
      }),
      caption: serpFoundRateCaption(d, t),
      metric: "avgRankRolling" as PerformanceChartMetric,
    },
    {
      key: "bestWorst",
      label: t("serp.detail.kpi.bestWorst"),
      value: `${d.bestPosition ?? "—"} / ${d.worstPosition ?? "—"}`,
      change: undefined,
      tone: undefined,
      caption:
        [
          extremeCaption(d.bestPositionDate),
          extremeCaption(d.worstPositionDate),
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      metric: "bestWorstBand" as PerformanceChartMetric,
    },
    {
      key: "range",
      label: t("serp.detail.kpi.range"),
      value: range ?? "—",
      unit: range !== null ? t("serp.detail.kpi.rangePlaces") : undefined,
      change: undefined,
      tone: undefined,
      caption: undefined,
      metric: "rankRangeRolling" as PerformanceChartMetric,
    },
    {
      key: "competitors",
      label: t("serp.detail.kpi.competitorsOnSerp"),
      value: present.length,
      unit: t("serp.detail.kpi.competitorsTracked", {
        total: competitors.length,
      }),
      change: undefined,
      tone: undefined,
      caption:
        ahead.length > 0
          ? t("serp.detail.kpi.competitorsAhead", { count: ahead.length })
          : undefined,
      metric: "competitorsPresent" as PerformanceChartMetric,
    },
    {
      key: "movement",
      label: t("serp.detail.kpi.serpMovement"),
      value:
        s && s.previousMeasuredAt !== null
          ? s.movement.entered + s.movement.left
          : "—",
      unit:
        s && s.previousMeasuredAt !== null
          ? t("serp.detail.kpi.movementChanges")
          : undefined,
      change: undefined,
      tone: undefined,
      caption:
        s && s.previousMeasuredAt !== null
          ? t("serp.detail.kpi.movementDetail", {
              entered: s.movement.entered,
              left: s.movement.left,
            })
          : undefined,
      metric: "serpMovement" as PerformanceChartMetric,
    },
    {
      key: "volume",
      label: t("serp.detail.kpi.searchVolume"),
      value: d.searchVolume ?? "—",
      unit: t("serp.detail.kpi.searchVolumeUnit"),
      change: undefined,
      tone: undefined,
      caption: undefined,
      metric: "searchVolume" as PerformanceChartMetric,
    },
    {
      key: "features",
      label: t("serp.detail.kpi.serpFeatures"),
      value: d.features.length,
      unit: t("serp.detail.kpi.featuresPresent"),
      change: undefined,
      tone: undefined,
      caption:
        ownedFeatureCount > 0
          ? t("serp.detail.kpi.featuresOwned", { count: ownedFeatureCount })
          : undefined,
      metric: "featureCount" as PerformanceChartMetric,
    },
    {
      key: "gscClicks",
      label: t("serp.detail.kpi.gscClicksLabel"),
      value: rangeGscClicks.value ?? "—",
      unit:
        rangeGscClicks.value !== null
          ? t("serp.detail.kpi.gscClicksRangeUnit")
          : undefined,
      change: undefined,
      tone: undefined,
      // The 28-day figure is a different window than this card's value, so
      // it is labelled as such rather than shown as a bare second number.
      caption:
        d.gscClicks !== null
          ? t("serp.detail.kpi.gscClicks", { clicks: d.gscClicks })
          : undefined,
      metric: "clicks" as PerformanceChartMetric,
    },
  ];
});

type UserPropertyResponse = { key: string; value: unknown };
type UserPropertyFetchOptions = {
  body?: unknown;
  headers?: HeadersInit;
  method?: string;
};

const userPropertyFetch = $fetch as <T>(
  url: string,
  options?: UserPropertyFetchOptions,
) => Promise<T>;

// normalizePerformanceMetrics falls back to ["clicks", "impressions"] for an
// empty stored value. impressions has no series here, so this page supplies
// its own default instead of inheriting one that would draw nothing.
const DEFAULT_SERP_KEYWORD_DETAIL_METRICS = [
  "exactRank",
] as PerformanceChartMetric[];

const selectedMetricsPropertyPath = `/api/user/properties/${encodeURIComponent(
  PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
)}`;

const { data: selectedMetricsProperty } =
  await useAsyncData<UserPropertyResponse>(
    `user-property:${PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY}`,
    () =>
      userPropertyFetch<UserPropertyResponse>(
        selectedMetricsPropertyPath,
        fetchOptions,
      ),
    {
      default: () => ({
        key: PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
        value: null,
      }),
    },
  );

const readStoredMetrics = (value: unknown) =>
  Array.isArray(value) && value.length > 0
    ? normalizePerformanceMetrics(value)
    : [...DEFAULT_SERP_KEYWORD_DETAIL_METRICS];

const selectedChartMetrics = ref<PerformanceChartMetric[]>(
  readStoredMetrics(selectedMetricsProperty.value?.value),
);
const selectedChartMetricsPending = ref(false);
const lastSavedChartMetrics = ref<PerformanceChartMetric[]>([
  ...selectedChartMetrics.value,
]);
let queuedChartMetrics: PerformanceChartMetric[] | null = null;
let persistChartMetricsPromise: Promise<void> | null = null;

watch(selectedMetricsProperty, (property) => {
  const metrics = readStoredMetrics(property?.value);
  selectedChartMetrics.value = metrics;
  lastSavedChartMetrics.value = [...metrics];
});

const persistChartMetrics = async (
  metrics: readonly PerformanceChartMetric[],
) => {
  queuedChartMetrics = [...metrics];

  if (persistChartMetricsPromise) return persistChartMetricsPromise;

  persistChartMetricsPromise = (async () => {
    selectedChartMetricsPending.value = true;
    try {
      while (queuedChartMetrics) {
        const nextMetrics = queuedChartMetrics;
        queuedChartMetrics = null;

        try {
          const response = await userPropertyFetch<UserPropertyResponse>(
            selectedMetricsPropertyPath,
            { method: "PUT", body: { value: nextMetrics } },
          );

          const metrics = readStoredMetrics(response.value);
          selectedChartMetrics.value = metrics;
          lastSavedChartMetrics.value = [...metrics];
        } catch (error) {
          console.error("Failed to save SERP keyword metric selection", error);

          if (!queuedChartMetrics) {
            selectedChartMetrics.value = [...lastSavedChartMetrics.value];
          }
        }
      }
    } finally {
      selectedChartMetricsPending.value = false;
      persistChartMetricsPromise = null;
    }
  })();

  return persistChartMetricsPromise;
};

function toggleChartMetric(metric: PerformanceChartMetric) {
  const nextMetrics = togglePerformanceMetric(
    selectedChartMetrics.value,
    metric,
  );

  if (nextMetrics.join("|") === selectedChartMetrics.value.join("|")) return;

  selectedChartMetrics.value = nextMetrics;
  void persistChartMetrics(nextMetrics);
}

const chartScalePropertyPath = `/api/user/properties/${encodeURIComponent(
  PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
)}`;

const { data: chartScaleProperty } = await useAsyncData<UserPropertyResponse>(
  `user-property:${PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY}`,
  () =>
    userPropertyFetch<UserPropertyResponse>(
      chartScalePropertyPath,
      fetchOptions,
    ),
  {
    default: () => ({
      key: PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
      value: null,
    }),
  },
);

// null, not a default: the chart reads that as "derive it from the date
// range", which is the right first impression for a keyword nobody has set
// a scale for yet.
const selectedChartScale = computed<PerformanceChartScale | null>(() =>
  chartScaleProperty.value?.value
    ? normalizePerformanceChartScale(chartScaleProperty.value.value)
    : null,
);

async function persistChartScale(scale: PerformanceChartScale) {
  try {
    chartScaleProperty.value = await userPropertyFetch<UserPropertyResponse>(
      chartScalePropertyPath,
      { method: "PUT", body: { value: scale } },
    );
  } catch (error) {
    console.error("Failed to save SERP keyword chart scale", error);
  }
}

const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;

// Every field the history endpoint derives is charted. `?? undefined`
// rather than `?? 0` throughout: PerformanceTrendPoint's fields are
// optional, and a missing day must leave a gap instead of drawing a zero.
const chartTrend = computed<PerformanceTrendPoint[]>(() =>
  (history.value?.history ?? []).map((point) => ({
    date: point.date,
    clicks: point.gscClicks ?? undefined,
    exactRank: point.exactRank ?? undefined,
    avgRankRolling: point.avgRankRolling ?? undefined,
    bestRankRolling: point.bestRankRolling ?? undefined,
    worstRankRolling: point.worstRankRolling ?? undefined,
    rankRangeRolling: point.rankRangeRolling ?? undefined,
    competitorsPresent: point.competitorsPresent ?? undefined,
    serpMovement: point.serpMovement ?? undefined,
    featureCount: point.featureCount ?? undefined,
    searchVolume: point.searchVolume ?? undefined,
  })),
);

// The selected filter range IS the chart's date range — same fix as the
// rankings page, no more deriving it from whatever data came back.
const dateRange = computed(() => ({
  start: performanceFilters.value.startDate,
  end: performanceFilters.value.endDate,
}));

const chartDateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const chartDateRangeLabel = computed(() => {
  const start = new Date(`${performanceFilters.value.startDate}T00:00:00.000Z`);
  const end = new Date(`${performanceFilters.value.endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";
  return `${chartDateLabelFormatter.format(start)} - ${chartDateLabelFormatter.format(end)}`;
});

const SERP_FEATURE_FLAGS: SerpFeatureFlag[] = [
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
  "compare_sites",
];

const showAbsentFeatures = ref(false);

const detailFeatures = computed(() => detail.value?.features ?? []);

const presentFeatures = computed(() =>
  SERP_FEATURE_FLAGS.filter((flag) => detailFeatures.value.includes(flag)),
);

const absentFeatures = computed(() =>
  SERP_FEATURE_FLAGS.filter((flag) => !detailFeatures.value.includes(flag)),
);

const absentFeatureCount = computed(() => absentFeatures.value.length);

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
      // blockRankAbsolute is the block's page position; `rank` is only the
      // item's index within its own block (a citation/listing index, not a
      // SERP position) — same false-position claim serp-snapshot-merge.ts
      // now refuses to make. Null when unknown, in which case no position is
      // shown at all rather than inventing one.
      byType.set(item.type, item.blockRankAbsolute);
    }
  }
  return [...byType.entries()];
});
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="detail?.keyword ?? keywordId"
      :crumbs="crumbs"
    >
      <template #actions>
        <Button variant="outline" size="sm" @click="trackingDialogOpen = true">
          {{ $t("serp.detail.trackingButton") }}
        </Button>
        <AppPrototypeDateRangeFilter
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :label="$t('serp.rankings.dateRangeLabel')"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
      </template>
    </AppPrototypePageHeader>
    <Dialog v-model:open="trackingDialogOpen">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{{ $t("serp.detail.trackingDialogTitle") }}</DialogTitle>
        </DialogHeader>
        <AppKeywordTrackingPanel
          v-if="detail"
          :detail="detail"
          :groups="groupsData.groups"
          :pages="pageOptions.pages"
          @patch="onTrackingPatch"
        />
      </DialogContent>
    </Dialog>

    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3"
      >
        <AppMetricCard
          v-for="card in kpiCards"
          :key="card.key"
          :label="card.label"
          :value="String(card.value)"
          :unit="card.unit"
          :change="card.change"
          :tone="card.tone"
          :caption="card.caption"
          selectable
          :selected="selectedChartMetrics.includes(card.metric)"
          :accent-color="metricColor(card.metric)"
          :aria-busy="selectedChartMetricsPending"
          @toggle="toggleChartMetric(card.metric)"
        />
      </div>

      <AppPrototypeTrendChart
        :trend="chartTrend"
        :date-range="dateRange"
        :date-range-label="chartDateRangeLabel"
        :selected-metrics="selectedChartMetrics"
        :model-value="selectedChartScale"
        @update:model-value="persistChartScale"
      />

      <AppSerpCompareSitesTrack :history="history?.history ?? []" />

      <div class="grid gap-4 xl:grid-cols-[1fr_290px]">
        <!-- min-w-0: without it the SERP list's truncated text can widen
             this grid column past a narrow viewport. -->
        <div class="prototype-card min-w-0 p-4">
          <p
            v-if="trackCompetitorError"
            role="alert"
            class="mb-2 text-xs text-destructive"
          >
            {{ trackCompetitorError }}
          </p>
          <AppSerpSnapshotList
            v-if="snapshot"
            :snapshot="snapshot"
            @track-competitor="onTrackCompetitor"
          />
          <p v-else class="text-xs text-muted-foreground">
            {{ $t("serp.detail.noSnapshot") }}
          </p>
        </div>
        <div class="space-y-4">
          <div
            v-if="snapshot && snapshot.competitors.length > 0"
            class="prototype-card p-4"
          >
            <AppKeywordCompetitorRail
              :competitors="snapshot.competitors"
              :own-rank="snapshot.ownRank"
            />
          </div>
          <div class="prototype-card space-y-2 p-4">
            <h2 class="text-sm font-semibold">
              {{ $t("serp.detail.featuresTitle") }}
            </h2>
            <div class="flex flex-wrap gap-1">
              <AppSerpFeatureBadge
                v-for="flag in presentFeatures"
                :key="flag"
                :feature="flag"
                :ownership="featureState(flag)"
              />
              <button
                v-if="absentFeatureCount > 0 && !showAbsentFeatures"
                type="button"
                class="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                :aria-label="$t('serp.detail.showAbsentFeatures')"
                @click="showAbsentFeatures = true"
              >
                {{
                  $t("serp.detail.absentFeatures", {
                    count: absentFeatureCount,
                  })
                }}
              </button>
              <AppSerpFeatureBadge
                v-for="flag in showAbsentFeatures ? absentFeatures : []"
                :key="`absent-${flag}`"
                :feature="flag"
                ownership="absent"
              />
            </div>
            <p
              v-if="ownedFeatures.length > 0"
              class="pt-1 text-xs text-muted-foreground"
            >
              {{ $t("serp.detail.ownedFeaturesLabel") }}:
              <span
                v-for="([flag, rank], index) in ownedFeatures"
                :key="flag"
                class="text-foreground"
              >
                <template v-if="index > 0">, </template>
                {{ SERP_FEATURE_LABELS[flag]
                }}<template v-if="rank !== null">
                  ({{ $t("serp.detail.ownedFeatureRank", { rank }) }})</template
                >
              </span>
            </p>
          </div>
          <AppSerpCompareSitesTile
            v-if="detail"
            :summary="detail.compareSites"
          />
        </div>
      </div>
    </section>
  </div>
</template>
