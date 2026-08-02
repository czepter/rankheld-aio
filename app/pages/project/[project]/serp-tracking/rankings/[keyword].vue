<script setup lang="ts">
import type { PerformanceTrendPoint } from "~/utils/project-performance-chart";
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Detail" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const keywordId = route.params.keyword as string;

const range = ref<"7d" | "90d" | "1y">("90d");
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

const gscComparison = computed(() => {
  const d = detail.value;
  if (!d) return null;
  return {
    gscAvgPosition: d.gscAvgPosition,
    exactRank: d.position,
  };
});

const serpFeatureFlags: SerpFeatureFlag[] = [
  "featured_snippet",
  "people_also_ask",
  "local_pack",
  "map",
  "knowledge_graph",
  "images",
];

const detailFeatures = computed(() => detail.value?.features ?? []);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="detail?.keyword ?? keywordId" :crumbs="crumbs" />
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
            :present="detailFeatures.includes(flag)"
          />
        </div>
      </div>
    </section>
  </div>
</template>
