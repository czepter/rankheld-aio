<script setup lang="ts">
import { formatInt } from "~/utils/prototype-format";
import type { SerpFeatureFlag, TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import type { TableCellValue } from "~/utils/prototype-data-table-sort";

type DataRow = Record<string, TableCellValue>;

definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Rankings" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

const { data, refresh } = useKeywordRankings(projectId);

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

const summaryCards = computed(() => {
  const s = data.value.summary;
  return [
    { key: "tracked", label: t("serp.rankings.kpiTracked"), value: formatInt(s.trackedCount) },
    { key: "avg", label: t("serp.rankings.kpiAvgPosition"), value: s.avgPosition === null ? "—" : s.avgPosition.toFixed(1) },
    { key: "top3", label: t("serp.rankings.kpiTop3"), value: formatInt(s.top3) },
    { key: "top10", label: t("serp.rankings.kpiTop10"), value: formatInt(s.top10) },
  ];
});

// Reuses the existing 3-segment distribution bar (good/needsImprovement/poor):
// good = Top 3, needsImprovement = rank 4-10, poor = everything else tracked
// (rank 11-100 folded together with unranked, since the component has no
// fourth slot — see design doc §6 "Rang-Buckets fest").
const distribution = computed(() => {
  const rows = filtered.value;
  const top3 = rows.filter((k) => typeof k.position === "number" && k.position <= 3).length;
  const top10 = rows.filter(
    (k) => typeof k.position === "number" && k.position > 3 && k.position <= 10,
  ).length;
  const rest = rows.length - top3 - top10;
  return { good: top3, needsImprovement: top10, poor: rest };
});

const rankingColumns = computed(() => [
  { key: "keyword", label: t("serp.rankings.columns.keyword") },
  { key: "position", label: t("serp.rankings.columns.position"), align: "right" as const },
  { key: "change", label: t("serp.rankings.columns.change"), align: "right" as const },
  { key: "volume", label: t("serp.rankings.columns.volume"), align: "right" as const },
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
        <AppTrackKeywordDialog :project-id="projectId" @tracked="refresh" />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <div class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4">
        <AppMetricCard
          v-for="card in summaryCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
        />
      </div>

      <div class="prototype-card p-4">
        <AppPrototypeDistributionBar
          :good="distribution.good"
          :needs-improvement="distribution.needsImprovement"
          :poor="distribution.poor"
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
    </section>
  </div>
</template>
