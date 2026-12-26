<script setup lang="ts">
import { formatCount, formatIsoDay } from "~~/shared/utils/detail-format";
import { displayDomain } from "~/utils/prototype-format";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import { shouldDownsampleToWeeks } from "~~/shared/utils/competitor-board";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.serpTracking.competitors",
});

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
    rank: number | null;
    participantCount: number;
  };
  meta: {
    overlapCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  asOf: string | null;
  duel: {
    visibility: {
      own: number | null;
      rival: number | null;
      ownDeltaVsComparison: number | null;
      rivalDeltaVsComparison: number | null;
    };
    avgPosition: { own: number | null; rival: number | null };
    coverage: {
      own: number | null;
      rival: number | null;
      rivalOnlyKeywordCount: number | null;
    };
    topTen: { own: number | null; rival: number | null };
    headToHead: {
      ownWins: number;
      rivalWins: number;
      ties: number;
    } | null;
  };
  series: {
    date: string;
    own: {
      visibility: number | null;
      avgPosition: number | null;
      coverage: number | null;
    };
    rival: {
      visibility: number | null;
      avgPosition: number | null;
      coverage: number | null;
    };
  }[];
  /** Why a side of a `series` point has no figures (RANKH-160). */
  seriesGaps?: {
    date: string;
    own: SerpGapReason[];
    rival: SerpGapReason[];
  }[];
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    own: Side;
    rival: Side;
    gap: number | null;
    gapScore: number;
    ownUnknown: boolean;
    rivalUnknown: boolean;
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

const detailRequest = useAsyncData(
  detailKey,
  () =>
    $fetch<DetailResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(competitorId)}/detail`,
      { ...fetchOptions, query: performanceFilters.value },
    ),
  { watch: [performanceFilters] },
);
await detailRequest;
const detail = detailRequest.data;

if (detailRequest.error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, message: "Competitor not found" });
}

const pageOptions = useAsyncData(`page-options:${projectId}`, () =>
  $fetch<{ pages: { id: string; url: string }[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
    fetchOptions,
  ),
);
const notes = useDetailNotes(projectId, () => ({
  startDate: performanceFilters.value.startDate,
  endDate: performanceFilters.value.endDate,
}));
await pageOptions;

const metric = ref<string | null>("visibility");

const state = computed(() => {
  if (detail.value) return "ready";
  return detailRequest.error.value ? "error" : "loading";
});
const busy = computed(
  () => state.value === "ready" && detailRequest.status.value === "pending",
);

const gapHref = computed(() =>
  localePath({
    path: `/project/${projectId}/research/keyword-gap`,
    query: { competitor: detail.value?.competitor.domain },
  }),
);
const title = computed(
  () => detail.value?.competitor.domain ?? t("serp.competitors.title"),
);
useHead({ title: () => title.value });

/* The crumbs lead back on the same period. */
const periodQuery = computed(() =>
  new URLSearchParams({
    startDate: performanceFilters.value.startDate,
    endDate: performanceFilters.value.endDate,
    compare: performanceFilters.value.compare,
  }).toString(),
);
const crumbs = computed(() => [
  {
    label: t("serp.overview.title"),
    to: localePath(`/project/${projectId}/serp-tracking?${periodQuery.value}`),
  },
  {
    label: t("detail.competitor.crumb"),
    to: localePath(
      `/project/${projectId}/serp-tracking/competitors?${periodQuery.value}`,
    ),
  },
]);

const ownName = computed(() => displayDomain(detail.value?.ownDomain ?? ""));
/* Without any measurement in the range the duel's zeros say nothing. */
const measured = computed(() => Boolean(detail.value?.meta.lastMeasuredAt));
const weekly = computed(() =>
  shouldDownsampleToWeeks(
    performanceFilters.value.startDate,
    performanceFilters.value.endDate,
  ),
);

const untracking = ref(false);
const untrackError = ref<string | null>(null);
const {
  confirming: confirmingUntrack,
  trigger: untrackTrigger,
  cancelButton: untrackCancel,
  ask: askUntrack,
  cancel: cancelUntrack,
  keepFocus,
} = useConfirmStep(() => untracking.value);

async function dismissUntrack() {
  if (await cancelUntrack()) untrackError.value = null;
}

async function untrack() {
  untracking.value = true;
  untrackError.value = null;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(competitorId)}`,
      { method: "DELETE" },
    );
    await navigateTo(
      localePath(`/project/${projectId}/serp-tracking/competitors`),
    );
  } catch {
    untrackError.value = t("detail.competitor.untrackError");
    untracking.value = false;
    await keepFocus();
  }
}
</script>

<template>
  <AppDetailPage :busy="busy">
    <RhDetailHeader :crumbs="crumbs" :title="title">
      <template v-if="detail" #chips>
        <RhChip v-if="detail.competitor.rank !== null">
          {{
            $t("detail.competitor.chips.place", {
              rank: detail.competitor.rank,
              total: detail.competitor.participantCount,
            })
          }}
        </RhChip>
        <RhChip>
          {{
            $t(
              "detail.competitor.chips.overlap",
              {
                overlap: formatCount(detail.meta.overlapCount),
                total: formatCount(detail.meta.keywordCount),
              },
              detail.meta.keywordCount,
            )
          }}
        </RhChip>
        <RhChip v-if="detail.meta.lastMeasuredAt">
          {{
            $t("detail.competitor.chips.measured", {
              date: formatIsoDay(detail.meta.lastMeasuredAt.slice(0, 10)),
            })
          }}
        </RhChip>
      </template>
      <template #actions>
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
        <template v-if="detail">
          <RhButton variant="secondary" :to="gapHref">
            {{ $t("research.gap.title") }}
          </RhButton>
          <AppCapabilityGate
            capability="project.write"
            :label="$t('serp.competitors.detail.untrack')"
          >
            <div
              v-if="confirmingUntrack"
              class="flex flex-wrap items-center gap-2"
              role="group"
              :aria-label="$t('detail.competitor.untrackConfirm')"
              @keydown.esc.stop.prevent="dismissUntrack"
            >
              <span class="text-sm text-fg-2">
                {{ $t("detail.competitor.untrackConfirm") }}
              </span>
              <RhButton
                variant="secondary"
                class="!text-red"
                :disabled="untracking"
                @click="untrack"
              >
                {{ $t("serp.competitors.detail.untrack") }}
              </RhButton>
              <RhButton
                ref="untrackCancel"
                variant="secondary"
                :disabled="untracking"
                @click="dismissUntrack"
              >
                {{ $t("detail.common.cancel") }}
              </RhButton>
            </div>
            <RhButton
              v-else
              ref="untrackTrigger"
              variant="secondary"
              @click="askUntrack"
            >
              {{ $t("serp.competitors.detail.untrack") }}
            </RhButton>
          </AppCapabilityGate>
        </template>
      </template>
    </RhDetailHeader>
    <p v-if="untrackError" role="alert" class="-mt-4 mb-4 text-sm text-red">
      {{ untrackError }}
    </p>

    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="state === 'error'"
      kind="error"
      @retry="detailRequest.refresh()"
    />
    <template v-else-if="detail">
      <!-- The day the tiles speak for. -->
      <p v-if="measured && detail.asOf" class="mb-2 text-[13px] text-fg-2">
        {{
          $t("serp.overview.rankBucketsAsOf", {
            date: formatIsoDay(detail.asOf),
          })
        }}
      </p>
      <AppCompetitorDuelStrip
        v-if="measured"
        v-model:metric="metric"
        :duel="detail.duel"
        :top-ten="detail.duel.topTen"
        :own-name="ownName"
        :rival-name="detail.competitor.domain"
      >
        <AppCompetitorDuelChart
          v-model:metric="metric"
          :series="detail.series"
          :series-gaps="detail.seriesGaps ?? []"
          :start-date="performanceFilters.startDate"
          :end-date="performanceFilters.endDate"
          :own-name="ownName"
          :rival-name="detail.competitor.domain"
          :weekly="weekly"
          :keyword-count="detail.meta.keywordCount"
          :marks="notes.marks.value"
          :loading="busy"
        />
      </AppCompetitorDuelStrip>
      <RhCard v-else>
        <p class="text-sm text-fg-2">
          {{ $t("serp.competitors.chart.noMeasurements") }}
        </p>
      </RhCard>

      <div class="mt-10 space-y-10">
        <div class="min-w-0">
          <AppDetailState
            v-if="pageOptions.error.value"
            kind="error"
            :message="$t('detail.competitor.pageLinksError')"
            compact
            @retry="pageOptions.refresh()"
          />
          <AppCompetitorKeywordDuelTable
            :rows="detail.keywords"
            :project-id="projectId"
            :page-options="pageOptions.data.value?.pages ?? []"
          />
        </div>

        <div
          class="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-10 lg:grid-cols-2"
        >
          <AppCompetitorRivalPages :pages="detail.rivalPages" />
          <AppCompetitorMovementList
            :movements="detail.movements"
            :project-id="projectId"
          />
        </div>

        <RhRowList
          :title="$t('serp.competitors.detail.compareSites.title')"
          :subtitle="$t('serp.competitors.detail.compareSites.description')"
          stacked="always"
        >
          <p
            v-if="detail.compareSites.measuredDays > 0"
            class="py-2.5 text-sm text-fg-2"
          >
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
          <AppCompetitorCompareSitesList
            :keywords="detail.compareSites.keywords"
            :measured-days="detail.compareSites.measuredDays"
            :project-id="projectId"
          />
        </RhRowList>

        <AppDetailNotes
          :project-id="projectId"
          :notes="notes.notes.value"
          :marks="notes.marks.value"
          :failed="notes.failed.value"
          @changed="notes.refresh()"
        />
      </div>
    </template>
  </AppDetailPage>
</template>
