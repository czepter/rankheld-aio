<script setup lang="ts">
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";

definePageMeta({ middleware: "auth", layout: "app", title: "Competitor" });

type Side = {
  position: number | null;
  url: string | null;
  title: string | null;
};

type DetailResponse = {
  ownDomain: string;
  competitor: {
    id: string;
    domain: string;
    label: string | null;
    rank: number;
    participantCount: number;
  };
  meta: {
    overlapCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  duel: {
    visibility: {
      own: number;
      rival: number;
      ownDeltaVsComparison: number | null;
      rivalDeltaVsComparison: number | null;
    };
    avgPosition: { own: number | null; rival: number | null };
    coverage: { own: number; rival: number; rivalOnlyKeywordCount: number };
    headToHead: { ownWins: number; rivalWins: number; ties: number };
  };
  series: {
    date: string;
    own: { visibility: number; avgPosition: number | null; coverage: number };
    rival: { visibility: number; avgPosition: number | null; coverage: number };
  }[];
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    own: Side;
    rival: Side;
    gap: number | null;
    gapScore: number;
  }[];
  rivalPages: {
    url: string;
    title: string | null;
    keywordCount: number;
    avgPosition: number | null;
  }[];
  movements: {
    cuid: string;
    keyword: string;
    direction: "gained" | "lost";
    ownFrom: number | null;
    ownTo: number | null;
    rivalFrom: number | null;
    rivalTo: number | null;
  }[];
  compareSites: {
    compareSitesDays: number;
    measuredDays: number;
    keywords: {
      cuid: string;
      keyword: string;
      position: number | null;
      lastSeenDate: string;
      compareSitesDays: number;
      measuredDays: number;
    }[];
  };
};

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const competitorId = route.params.competitor as string;

// Same filter mechanism as every GSC and SERP page — the page owns no time
// state of its own, the URL query is the source of truth for the date range.
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

function updateFilters(value: Partial<ProjectPerformanceFilters>) {
  router.replace({ query: { ...route.query, ...value } });
}

// SSR cookie forwarding — without this, a direct/refresh load of this page
// 401s server-side and the page renders empty even when data exists.
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const detailKey = computed(() => {
  const f = performanceFilters.value;
  return `competitor-detail:${projectId}:${competitorId}:${f.startDate}:${f.endDate}:${f.compare}`;
});

const { data: detail, error: detailError } = await useAsyncData(
  detailKey,
  () =>
    $fetch<DetailResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(competitorId)}/detail`,
      { ...fetchOptions, query: performanceFilters.value },
    ),
  { watch: [performanceFilters] },
);

if (detailError.value?.statusCode === 404) {
  throw createError({ statusCode: 404, message: "Competitor not found" });
}

const { data: pageOptionsData } = await useAsyncData(
  `page-options:${projectId}`,
  () =>
    $fetch<{ pages: { id: string; url: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] as { id: string; url: string }[] }) },
);

const metric = ref<"visibility" | "avgPosition" | "coverage">("visibility");

const crumbs = computed(() => [
  {
    label: t("nav.dashboard.performance"),
    to: localePath(`/project/${projectId}`),
  },
  {
    label: t("serp.competitors.title"),
    to: localePath(`/project/${projectId}/serp-tracking/competitors`),
  },
  { label: detail.value?.competitor.domain ?? "" },
]);

async function untrack() {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(competitorId)}`,
    { method: "DELETE" },
  );
  await navigateTo(
    localePath(`/project/${projectId}/serp-tracking/competitors`),
  );
}
</script>

<template>
  <div v-if="detail" class="prototype-screen">
    <AppPrototypePageHeader :title="detail.competitor.domain" :crumbs="crumbs">
      <template #actions>
        <span
          class="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground"
        >
          {{
            $t("serp.competitors.ranking.placeOf", {
              rank: detail.competitor.rank,
              total: detail.competitor.participantCount,
            })
          }}
        </span>
        <AppPrototypeDateRangeFilter
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :label="$t('serp.competitors.dateRangeLabel')"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
        <Button variant="ghost" @click="untrack">{{
          $t("serp.competitors.detail.untrack")
        }}</Button>
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-8">
      <p class="text-xs text-muted-foreground">
        {{
          $t("serp.competitors.detail.meta", {
            overlap: detail.meta.overlapCount,
            total: detail.meta.keywordCount,
            measuredAt: detail.meta.lastMeasuredAt ?? "—",
          })
        }}
      </p>

      <div class="space-y-3">
        <h2 class="text-sm font-semibold">
          {{ $t("serp.competitors.detail.duelTitle") }}
        </h2>
        <AppCompetitorDuelStrip :duel="detail.duel" />
      </div>

      <div class="space-y-3">
        <div class="flex items-end justify-between gap-4">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.detail.chartTitle") }}
          </h2>
          <div
            class="inline-flex overflow-hidden rounded-sm border border-border"
          >
            <button
              v-for="option in [
                'visibility',
                'avgPosition',
                'coverage',
              ] as const"
              :key="option"
              type="button"
              class="px-2.5 py-1 text-xs"
              :class="
                metric === option
                  ? 'bg-secondary text-foreground'
                  : 'text-muted-foreground'
              "
              @click="metric = option"
            >
              {{ $t(`serp.competitors.chart.metric.${option}`) }}
            </button>
          </div>
        </div>
        <AppCompetitorDuelChart :series="detail.series" :metric="metric" />
      </div>

      <div class="space-y-3">
        <h2 class="text-sm font-semibold">
          {{ $t("serp.competitors.detail.keywordsTitle") }}
        </h2>
        <AppCompetitorKeywordDuelTable
          :rows="detail.keywords"
          :project-id="projectId"
          :page-options="pageOptionsData.pages"
        />
      </div>

      <div class="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div class="space-y-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.detail.rivalPagesTitle") }}
          </h2>
          <AppCompetitorRivalPages :pages="detail.rivalPages" />
        </div>
        <div class="space-y-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.detail.movementsTitle") }}
          </h2>
          <AppCompetitorMovementList
            :movements="detail.movements"
            :project-id="projectId"
          />
        </div>
      </div>

      <div class="space-y-3">
        <h2 class="text-sm font-semibold">
          {{ $t("serp.competitors.detail.compareSites.title") }}
        </h2>
        <div class="text-xs text-muted-foreground">
          <p v-if="detail.compareSites.measuredDays > 0">
            {{
              $t(
                "serp.competitors.detail.compareSites.summary",
                {
                  present: detail.compareSites.compareSitesDays,
                  total: detail.compareSites.measuredDays,
                },
                detail.compareSites.measuredDays,
              )
            }}
          </p>
          <p>{{ $t("serp.competitors.detail.compareSites.description") }}</p>
        </div>
        <AppCompetitorCompareSitesList
          :keywords="detail.compareSites.keywords"
          :measured-days="detail.compareSites.measuredDays"
          :project-id="projectId"
        />
      </div>
    </section>
  </div>
</template>
