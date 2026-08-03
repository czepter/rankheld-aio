<script setup lang="ts">
import type { PerformanceTrendPoint } from "~/utils/project-performance-chart";
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";
import { normalizeSerpRange, type SerpRange } from "~/utils/serp-performance-filters";

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Detail" });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const keywordId = route.params.keyword as string;

const range = computed<SerpRange>(() => normalizeSerpRange(route.query.range));
function setRange(next: SerpRange) {
  router.replace({ query: { ...route.query, range: next } });
}

const { detail, history, snapshot } = useKeywordRankingDetail(
  projectId,
  keywordId,
  range,
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.rankings.title"), to: localePath(`/project/${projectId}/serp-tracking/rankings`) },
  { label: detail.value?.keyword ?? keywordId },
]);

const kpiCards = computed(() => {
  const d = detail.value;
  if (!d) return [];
  return [
    { key: "current", label: t("serp.detail.currentPosition"), value: d.position ?? "—" },
    { key: "best", label: t("serp.detail.bestPosition"), value: d.bestPosition ?? "—" },
    { key: "worst", label: t("serp.detail.worstPosition"), value: d.worstPosition ?? "—" },
    { key: "avg", label: t("serp.detail.avgPosition"), value: d.avgPosition ?? "—" },
  ];
});

const chartTrend = computed<PerformanceTrendPoint[]>(() =>
  (history.value?.history ?? []).map((point) => ({
    date: point.date,
    clicks: point.gscClicks ?? 0,
    exactRank: point.exactRank ?? undefined,
  })),
);

const dateRange = computed(() => {
  const points = history.value?.history ?? [];
  const today = new Date().toISOString().slice(0, 10);
  return {
    start: points[0]?.date ?? today,
    end: points[points.length - 1]?.date ?? today,
  };
});

// GSC "Realitäts-Check": GSC averages over 28d/devices/locations, SERP
// tracking measures the exact daily rank — they're expected to differ.
// Explains the direction/size of that gap instead of showing two bare
// numbers with no context.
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
        <AppSerpRangeSwitcher :model-value="range" @update:model-value="setRange" />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <div class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4">
        <AppMetricCard
          v-for="card in kpiCards"
          :key="card.key"
          :label="card.label"
          :value="String(card.value)"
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

        <div class="prototype-card space-y-2 p-4 md:col-span-2">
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
