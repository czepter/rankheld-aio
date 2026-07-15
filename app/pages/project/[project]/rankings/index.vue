<script setup lang="ts">
import {
  formatInt,
  formatOptionalPosition,
  formatTrendChange,
} from "~/utils/prototype-format";
import type {
  RankingsListResponse,
  SerpFeatureFlag,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";

definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Rankings" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data } = await useAsyncData(
  `project-rankings:${projectId}`,
  () =>
    $fetch<RankingsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/rankings`,
      fetchOptions,
    ),
  {
    default: () => ({
      summary: {
        trackedCount: 0,
        avgPosition: null,
        top3: 0,
        top10: 0,
        improved: 0,
        declined: 0,
      },
      keywords: [] as TrackedKeywordDto[],
    }),
  },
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
  { label: "SERP-Rankings" },
]);

const summaryCards = computed(() => {
  const s = data.value.summary;
  return [
    {
      key: "tracked",
      label: "Getrackte Keywords",
      value: formatInt(s.trackedCount),
    },
    {
      key: "avg",
      label: "Ø Rang (exakt)",
      value: formatOptionalPosition(s.avgPosition),
    },
    { key: "top3", label: "Top 3", value: formatInt(s.top3) },
    { key: "top10", label: "Top 10", value: formatInt(s.top10) },
  ];
});

const FEATURE_LABELS: Record<SerpFeatureFlag, string> = {
  featured_snippet: "Snippet",
  people_also_ask: "PAA",
  local_pack: "Local",
  map: "Map",
  knowledge_graph: "Knowledge",
  images: "Bilder",
  video: "Video",
  shopping: "Shopping",
  top_stories: "News",
  related_searches: "Related",
  ai_overview: "AI",
  sitelinks: "Sitelinks",
};

const rankingColumns = [
  { key: "keyword", label: "Keyword" },
  { key: "position", label: "Rang", align: "right" as const },
  { key: "change", label: "Δ", align: "right" as const },
  { key: "volume", label: "Volumen", align: "right" as const },
  { key: "features", label: "SERP-Features" },
  { key: "device", label: "Gerät" },
  { key: "status", label: "Status" },
];

const rankingRows = computed(() =>
  filtered.value.map((k) => ({
    keyword: k.keyword,
    position: k.pending ? "—" : formatOptionalPosition(k.position),
    change: k.pending ? "—" : formatTrendChange(k.change),
    volume: k.searchVolume === null ? "—" : formatInt(k.searchVolume),
    features:
      k.features.length > 0
        ? k.features.map((f) => FEATURE_LABELS[f] ?? f).join(", ")
        : "—",
    device: k.device === "mobile" ? "Mobil" : "Desktop",
    status: k.pending ? "Messung läuft" : "Aktiv",
  })),
);

const trackingSettingsPath = computed(() =>
  localePath(`/project/${projectId}/settings/serp-tracking`),
);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="SERP-Rankings" :crumbs="crumbs">
      <template #actions>
        <Button as="a" :href="trackingSettingsPath">Keyword hinzufügen</Button>
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4"
      >
        <AppMetricCard
          v-for="card in summaryCards"
          :key="card.key"
          :label="card.label"
          :value="card.value"
        />
      </div>

      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="ranking-search" class="sr-only">Keyword filtern</label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="ranking-search"
              v-model="search"
              type="search"
              placeholder="Keyword filtern"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="rankingColumns"
          :rows="rankingRows"
          empty-text="Noch keine getrackten Keywords. Lege im Tab „SERP-Tracking“ Keywords an, um den Rang täglich zu messen."
        />
      </div>
    </section>
  </div>
</template>
