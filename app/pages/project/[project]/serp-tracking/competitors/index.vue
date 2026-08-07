<script setup lang="ts">
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";

definePageMeta({ middleware: "auth", layout: "app", title: "Competitors" });

type BoardResponse = {
  ownDomain: string;
  meta: {
    competitorCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  series: {
    domain: string;
    own: boolean;
    points: {
      date: string;
      visibility: number;
      avgPosition: number | null;
      coverage: number;
    }[];
  }[];
  ranking: {
    id: string | null;
    domain: string;
    label: string | null;
    own: boolean;
    rank: number;
    visibility: number;
    visibilityDelta: number | null;
    avgPosition: number | null;
    coveragePct: number;
    overlapCount: number | null;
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
  };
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
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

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
  meta: { competitorCount: 0, keywordCount: 0, lastMeasuredAt: null },
  series: [],
  ranking: [],
  matrix: { keywords: [], domains: [], cells: [] },
};

const boardKey = computed(() => {
  const f = performanceFilters.value;
  return `competitor-board:${projectId}:${f.startDate}:${f.endDate}:${f.compare}`;
});

const { data: board, refresh: refreshBoard } = await useAsyncData(
  boardKey,
  () =>
    $fetch<BoardResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors/board`,
      { ...fetchOptions, query: performanceFilters.value },
    ),
  { default: () => emptyBoard, watch: [performanceFilters] },
);

const { data: suggestionsData, refresh: refreshSuggestions } =
  await useAsyncData(
    `competitor-suggestions:${projectId}`,
    () =>
      $fetch<{ suggestions: Suggestion[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions`,
        fetchOptions,
      ),
    { default: () => ({ suggestions: [] as Suggestion[] }) },
  );

const metric = ref<"visibility" | "avgPosition" | "coverage">("visibility");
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

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.competitors.title") },
]);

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
  } catch {
    errorMessage.value = t("serp.competitors.errorSubmit");
  } finally {
    submitting.value = false;
  }
}

async function removeCompetitor(id: string) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  await refreshBoard();
}

async function declineSuggestion(domain: string) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions/${encodeURIComponent(domain)}/decline`,
    { method: "POST" },
  );
  await refreshSuggestions();
}
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="$t('serp.competitors.title')"
      :crumbs="crumbs"
    >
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
        <Dialog v-model:open="addDialogOpen">
          <DialogTrigger as-child>
            <Button>
              <Icon name="lucide:plus" class="size-4" />
              {{ $t("serp.competitors.addButton") }}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{{
                $t("serp.competitors.dialogTitle")
              }}</DialogTitle>
              <DialogDescription>{{
                $t("serp.competitors.dialogDescription")
              }}</DialogDescription>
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
      </template>
    </AppPrototypePageHeader>

    <section class="prototype-content space-y-8">
      <p class="text-xs text-muted-foreground">
        {{
          $t("serp.competitors.meta", {
            competitors: board.meta.competitorCount,
            keywords: board.meta.keywordCount,
            measuredAt: board.meta.lastMeasuredAt ?? "—",
          })
        }}
      </p>

      <div v-if="!hasCompetitors" class="space-y-4">
        <AppEmptyState
          icon="lucide:swords"
          :title="$t('serp.competitors.emptyStateTitle')"
          :description="$t('serp.competitors.empty')"
        />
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
            <Button
              variant="outline"
              size="sm"
              @click="addCompetitor(suggestion.domain)"
            >
              {{ $t("serp.competitors.suggestions.track") }}
            </Button>
          </li>
        </ul>
      </div>

      <template v-else>
        <div class="space-y-3">
          <div class="flex items-end justify-between gap-4">
            <div>
              <h2 class="text-sm font-semibold">
                {{ $t("serp.competitors.chart.title") }}
              </h2>
              <p class="text-xs text-muted-foreground">
                {{ $t("serp.competitors.chart.subtitle") }}
              </p>
            </div>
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
          <AppCompetitorTrendChart :series="board.series" :metric="metric" />
        </div>

        <div class="space-y-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.competitors.ranking.title") }}
          </h2>
          <AppCompetitorRankingTable
            :rows="board.ranking"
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
            <p class="text-xs text-muted-foreground">
              {{ $t("serp.competitors.matrix.subtitle") }}
            </p>
          </div>
          <AppCompetitorMatrix :matrix="board.matrix" :project-id="projectId" />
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
        :suggestions="suggestionsData.suggestions"
        @add="addCompetitor"
        @decline="declineSuggestion"
      />
    </section>
  </div>
</template>
