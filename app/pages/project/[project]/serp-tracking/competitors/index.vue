<script setup lang="ts">
import { competitorCoverageGap } from "~~/shared/utils/competitor-board";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import { sectionState } from "~/utils/section-state";
import { unknownRankLabel } from "~/utils/unknown-rank";
import { formatIsoDay } from "~~/shared/utils/detail-format";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.serpTracking.competitors",
});

type BoardResponse = {
  ownDomain: string;
  meta: {
    competitorCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
    asOf: string | null;
    measurementDepth: number;
  };
  series: {
    domain: string;
    own: boolean;
    points: {
      date: string;
      visibility: number | null;
      avgPosition: number | null;
      coverage: number | null;
    }[];
  }[];
  ranking: {
    id: string | null;
    domain: string;
    label: string | null;
    own: boolean;
    rank: number | null;
    visibility: number | null;
    visibilityDelta: number | null;
    avgPosition: number | null;
    coveragePct: number | null;
    overlapCount: number | null;
    rankedCount: number | null;
    keywordCount: number | null;
    compareSites: { compareSitesDays: number; measuredDays: number };
  }[];
  matrix: {
    keywords: {
      cuid: string;
      keyword: string;
      volume: number | null;
      gapScore: number;
    }[];
    domains: string[];
    cells: (number | null)[][];
    unknown: boolean[][];
    checkedDepth?: (number | null)[];
  };
  ownOnDay: { volume: number | null; position: number | null }[];
};

type Suggestion = {
  domain: string;
  occurrenceCount: number;
  totalKeywordCount: number;
  avgPosition: number | null;
  kind: "site" | "directory";
};

const route = useRoute();
const router = useRouter();
const { $toast } = useNuxtApp();
const { t, locale } = useI18n();
const projectId = route.params.project as string;
const localePath = useLocalePath();
const findHref = computed(() =>
  localePath(`/project/${projectId}/research/competitors`),
);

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
// 401s server-side and the board renders empty even when data exists.
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const emptyBoard: BoardResponse = {
  ownDomain: "",
  meta: {
    competitorCount: 0,
    keywordCount: 0,
    lastMeasuredAt: null,
    asOf: null,
    measurementDepth: 0,
  },
  series: [],
  ranking: [],
  matrix: { keywords: [], domains: [], cells: [], unknown: [] },
  ownOnDay: [],
};

const boardKey = computed(() => {
  const f = performanceFilters.value;
  return `competitor-board:${projectId}:${f.startDate}:${f.endDate}:${f.compare}`;
});

const {
  data: board,
  status: boardStatus,
  refresh: refreshBoard,
} = await useAsyncData(
  boardKey,
  () =>
    $fetch<BoardResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/board`,
      { ...fetchOptions, query: performanceFilters.value },
    ),
  { default: () => emptyBoard, watch: [performanceFilters] },
);

const {
  data: suggestionsData,
  status: suggestionsStatus,
  refresh: refreshSuggestions,
} = await useAsyncData(
  `competitor-suggestions:${projectId}`,
  () =>
    $fetch<{ suggestions: Suggestion[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions`,
      fetchOptions,
    ),
  { default: () => ({ suggestions: [] as Suggestion[] }) },
);

/* The default is an empty board: while the request runs or after it failed it
   must not read as "no competitors". */
const boardState = computed(() => sectionState(boardStatus.value, board.value));

/* The rankings of the tracked keywords, or each domain's own figures. */
type Tab = "rankings" | "domains";
const TABS: Tab[] = ["rankings", "domains"];
const tab = computed<Tab>(() =>
  route.query.tab === "domains" ? "domains" : "rankings",
);
const tabQuery = (key: Tab) => ({
  ...route.query,
  tab: key === "rankings" ? undefined : key,
});

type ChartMetric = "visibility" | "avgPosition" | "coverage";
const metric = ref<ChartMetric>("visibility");
const metricOptions = computed(() =>
  (["visibility", "avgPosition", "coverage"] as const).map((key) => ({
    key,
    label: t(`serp.competitors.chart.metric.${key}`),
  })),
);
const panelOpen = ref(false);
const addDialogOpen = ref(false);
const domainInput = ref("");
const labelInput = ref("");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

const suggestionCount = computed(
  () => suggestionsData.value.suggestions.length,
);
const topSuggestions = computed(() =>
  suggestionsData.value.suggestions.slice(0, 3),
);
const hasCompetitors = computed(() => board.value.meta.competitorCount > 0);

/**
 * The board's headline numbers only make sense together: coverage counts
 * keywords, visibility weights them by volume. A project can rank for nearly
 * half its keywords and still score zero, and until the page said why, the
 * reader had to reconcile the two columns themselves.
 */
/* As the other figures: the keywords of the newest complete day. */
const ownPositions = computed(() =>
  board.value.ownOnDay.map((row) => row.position),
);

const coverage = computed(() =>
  competitorCoverageGap(board.value.ownOnDay, ownPositions.value),
);

const percent = (value: number | null | undefined) =>
  value == null ? unknownRankLabel(t) : `${value.toFixed(1)} %`;

const ownRow = computed(
  () => board.value.ranking.find((row) => row.own) ?? null,
);

const leaderRow = computed(
  () => board.value.ranking.find((row) => !row.own) ?? null,
);

const visibilityShare = computed(() => {
  const total = board.value.ranking.reduce(
    (sum, row) => sum + (row.visibility ?? 0),
    0,
  );
  /* A share of a sum with an unknown part would be wrong. */
  if (
    total <= 0 ||
    board.value.ranking.some((row) => row.visibility === null)
  ) {
    return [];
  }
  return board.value.ranking.map((row) => ({
    domain: row.domain,
    own: row.own,
    pct: Math.round(((row.visibility ?? 0) / total) * 1000) / 10,
  }));
});

const missingCount = computed(
  () => coverage.value.keywordCount - coverage.value.rankedCount,
);

const missingVolumeShare = computed(() =>
  coverage.value.totalVolume > 0
    ? Math.round(
        (coverage.value.missingVolume / coverage.value.totalVolume) * 100,
      )
    : 0,
);

/**
 * The keyword the board already ranks first by volume-weighted gap, paired
 * with the competitor sitting best on it — the single most useful next move.
 */
const biggestGap = computed(() => {
  const { matrix } = board.value;
  const index = matrix.unknown.findIndex((row) => !row[0]);
  const keyword = matrix.keywords[index];
  const cells = matrix.cells[index];
  if (!keyword || !cells) return null;

  let bestDomain: string | null = null;
  let bestPosition: number | null = null;
  cells.forEach((position, columnIndex) => {
    if (columnIndex === 0 || position === null) return;
    if (bestPosition === null || position < bestPosition) {
      bestPosition = position;
      bestDomain = board.value.matrix.domains[columnIndex] ?? null;
    }
  });

  return {
    keyword: keyword.keyword,
    cuid: keyword.cuid,
    volume: keyword.volume,
    ownPosition: cells[0] ?? null,
    bestDomain,
    bestPosition,
  };
});

const numberFormat = computed(() => new Intl.NumberFormat(locale.value));
const formatVolume = (value: number | null) =>
  value === null ? "\u2014" : numberFormat.value.format(value);

async function addCompetitor(domain: string, label?: string) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/competitors`, {
      method: "POST",
      body: { domain, label },
    });
    domainInput.value = "";
    labelInput.value = "";
    addDialogOpen.value = false;
    await Promise.all([refreshBoard(), refreshSuggestions()]);
    $toast.success(t("serp.competitors.added", { domain }));
  } catch {
    errorMessage.value = t("serp.competitors.errorSubmit");
    $toast.error(t("serp.competitors.errorSubmit"));
  } finally {
    submitting.value = false;
  }
}

async function removeCompetitor(id: string) {
  const domain = board.value.ranking.find((row) => row.id === id)?.domain ?? "";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
    await refreshBoard();
    $toast.success(t("serp.competitors.removed", { domain }));
  } catch {
    $toast.error(t("serp.competitors.errorRemove"));
  }
}

async function declineSuggestion(domain: string) {
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions/${encodeURIComponent(domain)}/decline`,
      { method: "POST" },
    );
    await refreshSuggestions();
    $toast.success(t("serp.competitors.declined", { domain }));
  } catch {
    $toast.error(t("serp.competitors.errorDecline"));
  }
}
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader :title="$t('serp.competitors.title')">
      <template #actions>
        <AppPrototypeDateRangeFilter
          v-if="tab === 'rankings'"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :label="$t('serp.competitors.dateRangeLabel')"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updateFilters"
        />
        <Button
          v-if="suggestionCount > 0"
          variant="outline"
          @click="panelOpen = true"
        >
          {{ $t("serp.competitors.suggestions.title") }}
          <span
            class="ml-1.5 rounded-full bg-secondary px-1.5 text-[11px] tabular-nums"
          >
            {{ suggestionCount }}
          </span>
        </Button>
        <AppCapabilityGate
          capability="project.write"
          :label="$t('serp.competitors.addButton')"
        >
          <Dialog v-model:open="addDialogOpen">
            <DialogTrigger as-child>
              <Button>
                <Icon name="lucide:plus" class="size-4" />
                {{ $t("serp.competitors.addButton") }}
              </Button>
            </DialogTrigger>
            <DialogContent :aria-describedby="undefined">
              <DialogHeader>
                <DialogTitle>{{
                  $t("serp.competitors.dialogTitle")
                }}</DialogTitle>
              </DialogHeader>
              <div class="space-y-3">
                <div class="space-y-1">
                  <label for="competitor-domain" class="text-xs font-medium">
                    {{ $t("serp.competitors.domainLabel") }}
                  </label>
                  <input
                    id="competitor-domain"
                    v-model="domainInput"
                    type="text"
                    :placeholder="$t('serp.competitors.domainPlaceholder')"
                    class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
                  />
                </div>
                <div class="space-y-1">
                  <label for="competitor-label" class="text-xs font-medium">
                    {{ $t("serp.competitors.labelLabel") }}
                  </label>
                  <input
                    id="competitor-label"
                    v-model="labelInput"
                    type="text"
                    class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
                  />
                </div>
                <p v-if="errorMessage" class="text-xs text-destructive">
                  {{ errorMessage }}
                </p>
              </div>
              <DialogFooter>
                <Button variant="outline" @click="addDialogOpen = false">
                  {{ $t("serp.competitors.cancel") }}
                </Button>
                <Button
                  variant="outline"
                  :disabled="submitting || !domainInput.trim()"
                  @click="addCompetitor(domainInput, labelInput || undefined)"
                >
                  {{
                    submitting
                      ? $t("serp.competitors.submitting")
                      : $t("serp.competitors.submit")
                  }}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </AppCapabilityGate>
      </template>
    </RhPageHeader>

    <nav
      class="mt-[22px] flex gap-5 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-line)] text-sm"
      :aria-label="$t('serp.competitors.title')"
    >
      <NuxtLink
        v-for="key in TABS"
        :key="key"
        :to="{ query: tabQuery(key) }"
        class="border-b-2 px-1 py-2.5 whitespace-nowrap"
        :class="
          tab === key
            ? 'border-fg text-fg'
            : 'border-transparent text-fg-2 hover:text-fg'
        "
        :aria-current="tab === key ? 'page' : undefined"
      >
        {{ $t(`serp.competitors.tabs.${key}`) }}
      </NuxtLink>
    </nav>

    <AppCompetitorDomains
      v-if="tab === 'domains'"
      class="mt-[26px]"
      :project-id="projectId"
      :competitor-count="board.meta.competitorCount"
    />

    <section v-else class="mt-[26px] space-y-8">
      <p
        v-if="suggestionsStatus === 'error'"
        class="text-xs text-destructive"
        role="alert"
      >
        {{ $t("listPages.competitors.suggestionsFailed") }}
      </p>

      <RhCard v-if="boardState !== 'ready'" :data-section-state="boardState">
        <p
          class="text-sm text-fg-2"
          :role="boardState === 'failed' ? 'alert' : undefined"
        >
          {{ boardState === "failed" ? $t("list.failed") : $t("list.loading") }}
        </p>
      </RhCard>

      <p v-if="boardState === 'ready'" class="text-xs text-muted-foreground">
        {{
          $t("serp.competitors.meta", {
            competitors: board.meta.competitorCount,
            keywords: board.meta.keywordCount,
            measuredAt: board.meta.lastMeasuredAt ?? "—",
          })
        }}
      </p>

      <div v-if="boardState === 'ready' && !hasCompetitors" class="space-y-4">
        <AppEmptyState
          icon="lucide:swords"
          :title="$t('serp.competitors.emptyStateTitle')"
          :description="$t('serp.competitors.empty')"
        />
        <div class="flex justify-center">
          <RhButton variant="secondary" :to="findHref">
            <Icon name="lucide:search" class="size-3.5" aria-hidden="true" />
            {{ $t("research.competitors.findMore") }}
          </RhButton>
        </div>
        <ul v-if="topSuggestions.length > 0" class="space-y-2">
          <li
            v-for="suggestion in topSuggestions"
            :key="suggestion.domain"
            class="flex items-center justify-between gap-3 rounded-md border border-border px-4 py-2 text-sm"
          >
            <span>
              {{ suggestion.domain }}
              <span class="text-xs text-muted-foreground">
                {{
                  $t("serp.competitors.suggestions.occurrence", {
                    count: suggestion.occurrenceCount,
                    total: suggestion.totalKeywordCount,
                  })
                }}
              </span>
            </span>
            <AppCapabilityGate capability="project.write">
              <Button
                variant="outline"
                size="sm"
                @click="addCompetitor(suggestion.domain)"
              >
                {{ $t("serp.competitors.suggestions.track") }}
              </Button>
            </AppCapabilityGate>
          </li>
        </ul>
      </div>

      <template v-else-if="boardState === 'ready'">
        <div
          v-if="missingCount > 0"
          class="flex items-center gap-3 rounded-md border border-primary/35 bg-primary/[0.05] px-4 py-3"
        >
          <Icon
            name="lucide:triangle-alert"
            class="size-4 shrink-0 text-primary"
          />
          <p class="text-[13px] leading-relaxed">
            <span class="font-semibold">
              {{
                $t("serp.competitors.diagnosis.headline", {
                  visibility: percent(ownRow?.visibility),
                  missing: missingCount,
                  total: coverage.keywordCount,
                })
              }}
            </span>
            <span class="text-muted-foreground">
              {{
                $t("serp.competitors.diagnosis.detail", {
                  missingVolume: formatVolume(coverage.missingVolume),
                  totalVolume: formatVolume(coverage.totalVolume),
                  share: `${missingVolumeShare} %`,
                })
              }}
            </span>
          </p>
        </div>

        <p v-if="board.meta.asOf" class="text-xs text-muted-foreground">
          {{
            $t("serp.overview.rankBucketsAsOf", {
              date: formatIsoDay(board.meta.asOf),
            })
          }}
        </p>
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div class="prototype-card p-4">
            <p class="text-[11px] text-muted-foreground">
              {{ $t("serp.competitors.kpi.place") }}
            </p>
            <p class="mt-1.5 tabular-nums text-2xl font-semibold">
              {{ ownRow?.rank ?? "—" }}
              <span class="text-base text-muted-foreground"
                >/ {{ board.ranking.length }}</span
              >
            </p>
          </div>

          <div class="prototype-card p-4">
            <p class="text-[11px] text-muted-foreground">
              {{ $t("serp.competitors.kpi.share") }}
            </p>
            <p class="mt-1.5 tabular-nums text-2xl font-semibold text-primary">
              {{ percent(ownRow?.visibility) }}
            </p>
            <div
              v-if="visibilityShare.length > 0"
              class="mt-2 flex h-1.5 gap-0.5"
            >
              <span
                v-for="entry in visibilityShare"
                :key="`share-${entry.domain}`"
                class="rounded-full"
                :class="entry.own ? 'bg-primary' : 'bg-muted-foreground/60'"
                :style="{ width: `${entry.pct}%` }"
              />
            </div>
            <p class="mt-1.5 text-xs text-muted-foreground">
              {{
                $t("serp.competitors.kpi.leader", {
                  domain: leaderRow?.domain ?? "—",
                  visibility: percent(leaderRow?.visibility),
                })
              }}
            </p>
          </div>

          <div class="prototype-card p-4">
            <p class="text-[11px] text-muted-foreground">
              {{ $t("serp.competitors.kpi.coverage") }}
            </p>
            <p class="mt-1.5 tabular-nums text-2xl font-semibold">
              <template v-if="!board.meta.asOf">{{ percent(null) }}</template>
              <template v-else>
                {{ coverage.rankedCount }}
                <span class="text-base text-muted-foreground"
                  >/ {{ coverage.keywordCount }}</span
                >
              </template>
            </p>
            <div class="mt-2 flex gap-0.5">
              <span
                v-for="(position, index) in ownPositions"
                :key="`coverage-${index}`"
                class="h-1.5 flex-1 rounded-full"
                :class="position === null ? 'bg-secondary' : 'bg-primary'"
              />
            </div>
          </div>

          <div class="prototype-card p-4">
            <p class="text-[11px] text-muted-foreground">
              {{ $t("serp.competitors.kpi.biggestGap") }}
            </p>
            <template v-if="biggestGap">
              <p class="mt-1.5 truncate text-[15px] font-semibold">
                {{ biggestGap.keyword }}
              </p>
              <p class="mt-1 text-xs text-muted-foreground">
                {{
                  $t("serp.competitors.kpi.biggestGapDetail", {
                    volume: formatVolume(biggestGap.volume),
                    own: biggestGap.ownPosition ?? "—",
                    domain: biggestGap.bestDomain ?? "—",
                    position: biggestGap.bestPosition ?? "—",
                  })
                }}
              </p>
            </template>
            <p v-else class="mt-1.5 text-sm text-muted-foreground">—</p>
          </div>
        </div>

        <RhCard class="min-w-0">
          <div class="flex flex-wrap items-start gap-x-4 gap-y-3">
            <div class="min-w-0 flex-[1_1_220px]">
              <h2 class="text-[15px] font-medium text-fg">
                {{ $t("serp.competitors.chart.title") }}
              </h2>
              <p class="mt-1.5 text-sm text-fg-2">
                {{ $t("serp.competitors.chart.subtitle") }}
              </p>
            </div>
            <RhMetricSeg
              :model-value="metric"
              :options="metricOptions"
              :label="$t('serp.competitors.chart.metricLabel')"
              @update:model-value="metric = $event as ChartMetric"
            />
          </div>
          <AppCompetitorTrendChart
            class="mt-[22px]"
            :series="board.series"
            :metric="metric"
          />
        </RhCard>

        <div class="space-y-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.ranking.title") }}
          </h2>
          <AppCompetitorRankingTable
            :rows="board.ranking"
            :series="board.series"
            :matrix="board.matrix"
            :compare="performanceFilters.compare"
            :project-id="projectId"
            @remove="removeCompetitor"
          />
        </div>

        <div class="space-y-3">
          <div>
            <h2 class="text-sm font-semibold">
              {{ $t("serp.competitors.matrix.title") }}
            </h2>
          </div>
          <AppCompetitorMatrix
            :measurement-depth="board.meta.measurementDepth"
            :matrix="board.matrix"
            :project-id="projectId"
          />
        </div>

        <div
          v-if="suggestionCount > 0"
          class="flex items-center justify-between gap-4 rounded-md border border-dashed border-border p-4"
        >
          <p class="text-sm text-muted-foreground">
            {{
              $t("serp.competitors.suggestions.inline", {
                count: suggestionCount,
              })
            }}
          </p>
          <Button variant="outline" @click="panelOpen = true">
            {{ $t("serp.competitors.suggestions.open") }}
          </Button>
        </div>
      </template>

      <AppCompetitorSuggestionsPanel
        v-model:open="panelOpen"
        :find-href="findHref"
        :suggestions="suggestionsData.suggestions"
        @add="addCompetitor"
        @decline="declineSuggestion"
      />
    </section>
  </div>
</template>
