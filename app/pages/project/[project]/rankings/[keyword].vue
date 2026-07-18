<script setup lang="ts">
import type { PerformanceTrendPoint } from "~/utils/project-performance-chart";
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Detail" });

const route = useRoute();
const localePath = useLocalePath();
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
  { label: "SERP-Rankings", to: localePath(`/project/${projectId}/rankings`) },
  { label: detail.value?.keyword ?? keywordId },
]);

const kpiCards = computed(() => {
  const d = detail.value;
  if (!d) return [];
  return [
    { key: "current", label: "Aktueller Rang", value: d.position ?? "—" },
    { key: "best", label: "Beste Position", value: d.bestPosition ?? "—" },
    { key: "worst", label: "Schlechteste Position", value: d.worstPosition ?? "—" },
    { key: "avg", label: "Ø Position", value: d.avgPosition ?? "—" },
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
          <h2 class="text-sm font-semibold">Realitäts-Check</h2>
          <p class="text-xs text-muted-foreground">
            GSC mittelt über Geräte, Standorte und Zeit — SERP-Tracking misst den
            exakten Tagesrang.
          </p>
          <dl v-if="gscComparison" class="space-y-1 text-sm">
            <div class="flex justify-between">
              <dt class="text-muted-foreground">GSC Ø-Position</dt>
              <dd class="tnum">{{ gscComparison.gscAvgPosition ?? "—" }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-muted-foreground">SERP-Rang (exakt)</dt>
              <dd class="tnum">{{ gscComparison.exactRank ?? "—" }}</dd>
            </div>
          </dl>
        </div>

        <div class="prototype-card space-y-2 p-4 md:col-span-2">
          <h2 class="text-sm font-semibold">Aktuelle SERP · Top 100</h2>
          <AppSerpSnapshotList v-if="snapshot" :snapshot="snapshot" />
          <p v-else class="text-xs text-muted-foreground">
            Noch kein SERP-Snapshot vorhanden.
          </p>
        </div>
      </div>

      <div class="prototype-card space-y-2 p-4">
        <h2 class="text-sm font-semibold">SERP-Features</h2>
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
