<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { computed, ref } from "vue";

import {
  formatInt,
  formatOptionalPosition,
  formatPct,
  formatTrendChange,
} from "~/utils/prototype-format";
import { projectKeywordGroupPath } from "~~/shared/utils/keyword-group-paths";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";
import type {
  KeywordGroupListResponse,
  KeywordGroupRuleInput,
  KeywordGroupSuggestionsResponse,
} from "~~/shared/types/keyword-groups";

definePageMeta({ middleware: "auth", layout: "app", title: "Gruppen" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const normalizedFilterQuery = computed(() =>
  projectPerformanceFiltersToQuery(performanceFilters.value),
);
const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);
// Loaded for the create form's live "≈ N Treffer" preview (client-side match).
const { queries } = await useProjectData(projectId, normalizedFilterQuery);

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const groupsKey = computed(
  () => `project-groups:${projectId}:${filterQueryString.value}`,
);

const { data: groupsData, refresh: refreshGroups } = await useAsyncData(
  groupsKey,
  () =>
    $fetch<KeywordGroupListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/groups?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }), watch: [filterQueryString] },
);

const groups = computed(() => groupsData.value.groups);

const suggestionsKey = computed(
  () => `project-group-suggestions:${projectId}:${filterQueryString.value}`,
);
const { data: suggestionsData, refresh: refreshSuggestions } =
  await useAsyncData(
    suggestionsKey,
    () =>
      $fetch<KeywordGroupSuggestionsResponse>(
        `/api/projects/${encodeURIComponent(projectId)}/groups/suggestions?${filterQueryString.value}`,
        fetchOptions,
      ),
    { default: () => ({ suggestions: [] }), watch: [filterQueryString] },
  );
const suggestions = computed(() => suggestionsData.value.suggestions);

const seedingTerm = ref<string | null>(null);
const seedGroupFromSuggestion = async (term: string) => {
  seedingTerm.value = term;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/groups`, {
      method: "POST",
      body: { name: term, rules: [{ mode: "contains", term }] },
    });
    await Promise.all([refreshGroups(), refreshSuggestions()]);
  } catch {
    // A name clash (group already exists) is non-fatal here; ignore.
  } finally {
    seedingTerm.value = null;
  }
};

const search = ref("");
const filteredGroups = computed(() =>
  search.value
    ? groups.value.filter((group) =>
        group.name.toLowerCase().includes(search.value.toLowerCase()),
      )
    : groups.value,
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Gruppen" },
]);

const updatePerformanceFilters = async (
  nextFilters: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      ...projectPerformanceFiltersToQuery({
        ...performanceFilters.value,
        ...nextFilters,
      }),
    },
  });
};

const formatTrend = (change: number | null) =>
  change === null ? "—" : `${change >= 0 ? "+" : ""}${change}`;

const groupPath = (group: { id: string }) =>
  localePath(
    `${projectKeywordGroupPath(projectId, group)}?${filterQueryString.value}`,
  );

const groupRows = computed(() =>
  filteredGroups.value.map((group) => ({
    name: group.name,
    rules: formatInt(group.ruleCount),
    keywords: group.capped
      ? `≥ ${formatInt(group.matchedQueryCount)}`
      : formatInt(group.matchedQueryCount),
    clicks: formatInt(group.clicks),
    clicksDelta: group.deltaClicks
      ? formatTrendChange(group.deltaClicks)
      : "",
    impressions: formatInt(group.impressions),
    impressionsDelta: group.deltaImpressions
      ? formatTrendChange(group.deltaImpressions)
      : "",
    ctr: formatPct(group.ctr),
    position: formatOptionalPosition(group.position),
    trend: formatTrend(group.change),
    to: groupPath(group),
  })),
);

const groupColumns = [
  { key: "name", label: "Gruppe" },
  { key: "rules", label: "Regeln", align: "right" as const },
  { key: "keywords", label: "Keywords", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Trend", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const formOpen = ref(false);
const submitting = ref(false);
const formError = ref<string | null>(null);

const openForm = () => {
  formError.value = null;
  formOpen.value = true;
};
const closeForm = () => {
  formOpen.value = false;
  formError.value = null;
};

const createGroup = async (payload: {
  name: string;
  rules: KeywordGroupRuleInput[];
}) => {
  submitting.value = true;
  formError.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/groups`, {
      method: "POST",
      body: payload,
    });
    closeForm();
    await Promise.all([refreshGroups(), refreshSuggestions()]);
  } catch (error) {
    formError.value = resolveGroupErrorMessage(error);
  } finally {
    submitting.value = false;
  }
};

const onCreate = async (payload: {
  name: string;
  rules: KeywordGroupRuleInput[];
}) => {
  await createGroup(payload);
};

function resolveGroupErrorMessage(error: unknown): string {
  const data = (error as { data?: { statusMessage?: string; message?: string } })
    ?.data;
  const statusMessage =
    data?.statusMessage ??
    data?.message ??
    (error as { statusMessage?: string })?.statusMessage;
  if (statusMessage === "Gruppenname bereits vergeben") {
    return "Eine Gruppe mit diesem Namen existiert bereits.";
  }
  return "Die Gruppe konnte nicht gespeichert werden.";
}
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Gruppen" :crumbs="crumbs">
      <template #actions>
        <AppPrototypeDateRangeFilter
          label="Zeitraum"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <AppPrototypeSelectFilter
          label="Land"
          :model-value="performanceFilters.country"
          :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
          @update:model-value="updatePerformanceFilters({ country: $event })"
        />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="group-search" class="sr-only">Gruppe filtern</label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="group-search"
              v-model="search"
              type="search"
              placeholder="Gruppe filtern"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>

        <template #actions>
          <Button :disabled="formOpen" @click="openForm">
            Neue Gruppe
          </Button>
        </template>
      </AppPrototypeToolbar>

      <div
        v-if="formOpen"
        class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
        @click.self="closeForm"
      >
        <AppKeywordGroupForm
          :queries="queries"
          :submitting="submitting"
          :error-message="formError"
          class="w-full max-w-3xl"
          @submit="onCreate"
          @cancel="closeForm"
        />
      </div>

      <div
        v-if="suggestions.length > 0"
        class="prototype-card overflow-hidden"
      >
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">Vorschläge</h2>
          <p class="mt-1 text-xs text-muted-foreground">
            Häufige Begriffe aus deinen Suchanfragen, die noch keiner Gruppe
            zugeordnet sind. Ein Klick erstellt eine Gruppe mit der Regel
            „enthält“.
          </p>
        </div>
        <div class="flex flex-wrap gap-2 px-4 py-3">
          <button
            v-for="suggestion in suggestions"
            :key="suggestion.term"
            type="button"
            :disabled="seedingTerm === suggestion.term"
            class="inline-flex items-center gap-2 rounded-sm border border-border bg-secondary px-2.5 py-1.5 text-xs transition-colors hover:border-primary disabled:opacity-50"
            @click="seedGroupFromSuggestion(suggestion.term)"
          >
            <span class="font-mono text-foreground">{{ suggestion.term }}</span>
            <span class="text-muted-foreground">
              {{ formatInt(suggestion.matchedQueryCount) }} Keywords ·
              {{ formatInt(suggestion.clicks) }} Klicks
            </span>
            <Icon
              name="lucide:plus"
              class="size-3.5 text-primary"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="groupColumns"
          :rows="groupRows"
          :row-to="rowDestination"
          empty-text="Noch keine Gruppen. Erstelle eine Gruppe, um verwandte Suchanfragen (z. B. „hochzeitsfotograf“) zu bündeln."
        >
          <template #cell-clicks="{ row }">
            <div class="flex flex-col items-end leading-tight">
              <span>{{ row.clicks }}</span>
              <span
                v-if="row.clicksDelta"
                class="text-[11px] text-muted-foreground"
              >
                {{ row.clicksDelta }}
              </span>
            </div>
          </template>
          <template #cell-impressions="{ row }">
            <div class="flex flex-col items-end leading-tight">
              <span>{{ row.impressions }}</span>
              <span
                v-if="row.impressionsDelta"
                class="text-[11px] text-muted-foreground"
              >
                {{ row.impressionsDelta }}
              </span>
            </div>
          </template>
        </AppPrototypeDataTable>
      </div>
    </section>
  </div>
</template>
