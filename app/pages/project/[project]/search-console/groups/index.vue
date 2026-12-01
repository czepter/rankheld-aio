<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { computed, ref } from "vue";

import {
  formatInt,
  formatOptionalPosition,
  formatPct,
} from "~/utils/prototype-format";
import {
  barPercent,
  emptyRowsText,
  largest,
  positionSortValue,
  QUERY_LIST_CAP,
  readyCount,
} from "~/utils/rh-list";
import { fullStop, rangeLabel } from "~/utils/search-console-section";
import { sectionState } from "~/utils/section-state";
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
const { queries, queriesStatus } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);
const queriesState = computed(() =>
  sectionState(queriesStatus.value, queries.value),
);
const previewNote = computed(() =>
  queries.value.length >= QUERY_LIST_CAP
    ? `unter den Top ${QUERY_LIST_CAP} Suchanfragen nach Klicks`
    : undefined,
);

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const groupsKey = computed(
  () => `project-groups:${projectId}:${filterQueryString.value}`,
);

const {
  data: groupsData,
  status: groupsStatus,
  refresh: refreshGroups,
} = await useAsyncData(
  groupsKey,
  () =>
    $fetch<KeywordGroupListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/groups?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }), watch: [filterQueryString] },
);

const groups = computed(() => groupsData.value.groups);
const groupsState = computed(() =>
  sectionState(groupsStatus.value, groupsData.value),
);

const suggestionsKey = computed(
  () => `project-group-suggestions:${projectId}:${filterQueryString.value}`,
);
const {
  data: suggestionsData,
  status: suggestionsStatus,
  refresh: refreshSuggestions,
} = await useAsyncData(
  suggestionsKey,
  () =>
    $fetch<KeywordGroupSuggestionsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/groups/suggestions?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: () => ({ suggestions: [] }), watch: [filterQueryString] },
);
const suggestions = computed(() => suggestionsData.value.suggestions);
const suggestionsState = computed(() =>
  sectionState(suggestionsStatus.value, suggestionsData.value),
);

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

const description = computed(() =>
  fullStop(
    `${readyCount(groupsState.value, groups.value.length)} Gruppen bündeln verwandte Suchanfragen und zeigen ihre Leistung ${rangeLabel(performanceFilters.value)}`,
  ),
);

const emptyText = computed(() =>
  emptyRowsText({
    loaded: groups.value.length,
    noData:
      "Noch keine Gruppen. Erstelle eine Gruppe, um verwandte Suchanfragen (z. B. „hochzeitsfotograf“) zu bündeln.",
  }),
);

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

const groupPath = (group: { id: string }) =>
  localePath(
    `${projectKeywordGroupPath(projectId, group)}?${filterQueryString.value}`,
  );

const maxClicks = computed(() =>
  largest(groups.value.map((group) => group.clicks)),
);

const groupRows = computed(() =>
  filteredGroups.value.map((group) => ({
    name: group.name,
    rulesSort: group.ruleCount,
    keywordsSort: group.matchedQueryCount,
    clicksSort: group.clicks,
    clicksShare: barPercent(group.clicks, maxClicks.value),
    impressionsSort: group.impressions,
    ctrSort: group.ctr,
    positionSort: positionSortValue(group.position),
    rules: formatInt(group.ruleCount),
    keywords: group.capped
      ? `≥ ${formatInt(group.matchedQueryCount)}`
      : formatInt(group.matchedQueryCount),
    clicks: formatInt(group.clicks),
    clicksDelta: group.deltaClicks || null,
    impressions: formatInt(group.impressions),
    impressionsDelta: group.deltaImpressions || null,
    ctr: formatPct(group.ctr),
    position: formatOptionalPosition(group.position),
    trend: group.change,
    to: groupPath(group),
  })),
);

const groupColumns = [
  { key: "name", label: "Gruppe", clip: true },
  { key: "rules", label: "Regeln", align: "right" as const },
  { key: "keywords", label: "Keywords", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Veränderung (7 T)", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const sortValueFor = (row: Record<string, TableCellValue>, columnKey: string) =>
  row[`${columnKey}Sort`];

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
  const data = (
    error as { data?: { statusMessage?: string; message?: string } }
  )?.data;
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
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader title="Gruppen" :description="description">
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
        <RhButton :disabled="formOpen" @click="openForm">
          Neue Gruppe
        </RhButton>
      </template>
    </RhPageHeader>

    <RhFilterBar class="mt-[26px]">
      <RhSearchField v-model="search" label="Gruppe filtern" />
      <AppPrototypeSelectFilter
        label="Land"
        :model-value="performanceFilters.country"
        :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
        @update:model-value="updatePerformanceFilters({ country: $event })"
      />
    </RhFilterBar>

    <div
      v-if="formOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      @click.self="closeForm"
    >
      <AppKeywordGroupForm
        :queries="queries"
        :preview-state="queriesState"
        :preview-note="previewNote"
        :submitting="submitting"
        :error-message="formError"
        class="w-full max-w-3xl"
        @submit="onCreate"
        @cancel="closeForm"
      />
    </div>

    <RhCard v-if="suggestionsState === 'failed'" class="mt-3.5">
      <p class="text-sm text-fg-2" role="alert">
        Die Vorschläge konnten nicht geladen werden.
      </p>
    </RhCard>
    <!-- Also while refreshing after a click: removing the card would drop the
         keyboard focus. A new period starts with an empty list. -->
    <RhCard
      v-else-if="suggestions.length > 0"
      class="mt-3.5"
      title="Vorschläge"
      subtitle="Häufige Begriffe aus deinen Suchanfragen, die noch keiner Gruppe zugeordnet sind. Ein Klick erstellt eine Gruppe mit der Regel „enthält“."
    >
      <div class="mt-3.5 flex flex-wrap gap-2">
        <button
          v-for="suggestion in suggestions"
          :key="suggestion.term"
          type="button"
          :disabled="seedingTerm === suggestion.term"
          class="inline-flex cursor-pointer items-center gap-2 rounded-md bg-raised px-2.5 py-1.5 text-[13px] transition-colors hover:bg-btn-hover focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          @click="seedGroupFromSuggestion(suggestion.term)"
        >
          <span class="text-fg">{{ suggestion.term }}</span>
          <span class="text-fg-2">
            {{ formatInt(suggestion.matchedQueryCount) }} Keywords ·
            {{ formatInt(suggestion.clicks) }} Klicks
          </span>
          <Icon
            name="lucide:plus"
            class="size-3.5 text-fg"
            aria-hidden="true"
          />
        </button>
      </div>
    </RhCard>

    <!-- No sum: a query can belong to several groups. -->
    <RhListTable
      class="mt-3.5"
      :columns="groupColumns"
      :rows="groupRows"
      :state="groupsState"
      :reset-key="`${filterQueryString}|${search}`"
      :row-to="rowDestination"
      :sort-value-for="sortValueFor"
      :initial-sort="{ columnKey: 'clicks', direction: 'desc' }"
      :empty-text="emptyText"
    >
      <template #cell-clicks="{ row }">
        <div class="flex flex-col items-end leading-tight">
          <RhBarCell
            :value="String(row.clicks)"
            :percent="Number(row.clicksShare)"
          />
          <AppRankDeltaCell
            v-if="row.clicksDelta"
            :change="row.clicksDelta as number"
          />
        </div>
      </template>
      <template #cell-impressions="{ row }">
        <div class="flex flex-col items-end leading-tight">
          <span>{{ row.impressions }}</span>
          <AppRankDeltaCell
            v-if="row.impressionsDelta"
            :change="row.impressionsDelta as number"
          />
        </div>
      </template>
      <template #cell-trend="{ row }">
        <AppRankDeltaCell :change="row.trend as number" />
      </template>
    </RhListTable>
  </div>
</template>
