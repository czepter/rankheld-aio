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
import { fullStop } from "~/utils/search-console-section";
import { formatAxisDay } from "~/utils/rh-chart";
import { groupSaveErrorMessage } from "~/utils/save-as-group";
import { sectionState } from "~/utils/section-state";
import { bingWeeksRange } from "~/utils/bing-section";
import {
  combinedNoticeKey,
  combinedWeeks,
} from "~/utils/search-performance-list";
import { projectKeywordGroupPath } from "~~/shared/utils/keyword-group-paths";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
  translatedCountryOptions,
} from "~/utils/project-performance-filters";
import type { SearchPerformanceBingMeta } from "~~/shared/types/search-performance";
import type {
  KeywordGroupListResponse,
  KeywordGroupRuleInput,
  KeywordGroupSuggestionsResponse,
} from "~~/shared/types/keyword-groups";
import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "searchConsole.groups.title",
});

const { t, locale } = useI18n();
const listLabels = useRhListLabels();
const countryOptions = computed(() => translatedCountryOptions(t));

const { $toast } = useNuxtApp();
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
  { feeds: ["queries"] },
);
const queriesState = computed(() =>
  sectionState(queriesStatus.value, queries.value),
);
const previewNote = computed(() =>
  queries.value.length >= QUERY_LIST_CAP
    ? t("searchConsole.queries.previewCapped", { cap: QUERY_LIST_CAP })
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

/* Source: the same table for Google, Bing and both. Asked only when the
   source includes Bing; Google alone keeps the requests of a project without
   Bing. */
const {
  source,
  available: bingAvailable,
  includeGoogle,
  includeBing,
  needsReconnect,
  status: bingStatus,
} = useSearchPerformanceSource(projectId);

const combinedQueryString = computed(
  () => `${filterQueryString.value}&source=${source.value}`,
);
const {
  data: combinedData,
  status: combinedRequest,
  error: combinedError,
} = useCombinedSection<
  KeywordGroupListResponse & { bing?: SearchPerformanceBingMeta }
>(projectId, "groups", combinedQueryString, includeBing);
const combinedLoading = computed(
  () =>
    includeBing.value &&
    !combinedError.value &&
    (combinedRequest.value === "pending" || !combinedData.value),
);
/* A failed Bing request leaves the Google list. */
const usesCombined = computed(
  () => includeBing.value && !combinedError.value && !!combinedData.value,
);
/* The Bing source is its own request: Google's groups never stand in for it.
   Only the combined source falls back to the Google list, with a notice. */
const bingOnlySource = computed(
  () => includeBing.value && !includeGoogle.value,
);
const groups = computed(() => {
  if (usesCombined.value) return combinedData.value!.groups;
  return bingOnlySource.value ? [] : groupsData.value.groups;
});
const groupsState = computed(() => {
  if (combinedLoading.value) return "loading";
  if (bingOnlySource.value) {
    return sectionState(
      combinedError.value ? "error" : "success",
      combinedData.value,
    );
  }
  return sectionState(groupsStatus.value, groupsData.value);
});
const bingMeta = computed(() => combinedData.value?.bing ?? null);
const notice = computed(() =>
  combinedNoticeKey({
    includeBing: includeBing.value,
    requestFailed: !!combinedError.value,
    meta: bingMeta.value,
  }),
);
const bingWeeks = computed(() =>
  bingMeta.value?.excludedReason
    ? null
    : combinedWeeks({
        includeBing: usesCombined.value,
        meta: bingMeta.value,
      }),
);
const weeksText = computed(() => {
  if (!bingWeeks.value) return null;
  const range = bingWeeksRange(bingWeeks.value, locale.value);
  return range
    ? t("searchPerformance.bingWeeks", range)
    : t("searchPerformance.bingMissing");
});
const reconnectDate = computed(() =>
  bingStatus.value?.reauthRequiredAt
    ? formatAxisDay(
        bingStatus.value.reauthRequiredAt.slice(0, 10),
        locale.value,
      )
    : "",
);
const reconnectHref = computed(() =>
  withOAuthLocale(
    `/api/bing/oauth-start?projectCuid=${encodeURIComponent(projectId)}&returnTo=settings-bing`,
    locale.value,
  ),
);
const tableState = computed(() => groupsState.value);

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
    $toast.success(t("searchConsole.groups.created", { term }));
  } catch (error) {
    $toast.error(t(groupSaveErrorMessage(error)));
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

const description = computed(() => {
  const count = readyCount(
    groupsState.value,
    groups.value.length,
    locale.value,
  );
  const subject = t(
    "searchConsole.groups.count",
    { count },
    groups.value.length,
  );
  const range = t("searchConsole.range", {
    from: formatAxisDay(performanceFilters.value.startDate, locale.value),
    to: formatAxisDay(performanceFilters.value.endDate, locale.value),
  });
  return fullStop(`${subject} ${range}`);
});

const emptyText = computed(() =>
  emptyRowsText({
    loaded: groups.value.length,
    noData: t("searchConsole.groups.empty"),
    noMatch: t("list.noMatch"),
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
    rules: formatInt(group.ruleCount, locale.value),
    keywords: group.capped
      ? `≥ ${formatInt(group.matchedQueryCount, locale.value)}`
      : formatInt(group.matchedQueryCount, locale.value),
    clicks: formatInt(group.clicks, locale.value),
    clicksDelta: group.deltaClicks || null,
    impressions: formatInt(group.impressions, locale.value),
    impressionsDelta: group.deltaImpressions || null,
    ctr: formatPct(group.ctr, locale.value),
    position: formatOptionalPosition(group.position, locale.value),
    trend: group.change,
    to: groupPath(group),
  })),
);

const groupColumns = computed(() => [
  { key: "name", label: t("exports.columns.group"), clip: true },
  {
    key: "rules",
    label: t("searchConsole.groups.rules"),
    align: "right" as const,
  },
  {
    key: "keywords",
    label: t("exports.columns.keywords"),
    align: "right" as const,
  },
  {
    key: "clicks",
    label: t("searchConsole.kpi.clicks"),
    align: "right" as const,
  },
  {
    key: "impressions",
    label: t("searchConsole.kpi.impressions"),
    align: "right" as const,
  },
  { key: "ctr", label: t("searchConsole.kpi.ctr"), align: "right" as const },
  {
    key: "position",
    label: t("searchConsole.kpi.position"),
    align: "right" as const,
  },
  {
    key: "trend",
    label: t("exports.columns.change7d"),
    align: "right" as const,
  },
]);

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
    formError.value = t(groupSaveErrorMessage(error));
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
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader
      :title="$t('searchConsole.groups.title')"
      :description="description"
    >
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="$t('gscPeriod.label')"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <AppCapabilityGate
          capability="project.write"
          :label="$t('searchConsole.groups.add')"
        >
          <RhButton :disabled="formOpen" @click="openForm">
            {{ $t("searchConsole.groups.add") }}
          </RhButton>
        </AppCapabilityGate>
      </template>
    </RhPageHeader>

    <div
      v-if="needsReconnect"
      class="mt-[26px] flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
      data-bing-reauth
    >
      <p class="text-sm text-amber">
        {{ $t("bing.gate.expired", { date: reconnectDate }) }}
      </p>
      <AppCapabilityGate
        capability="google.connect"
        :label="$t('bing.reconnect')"
      >
        <a
          :href="reconnectHref"
          class="shrink-0 rounded-md border border-amber/50 px-3 py-1.5 text-sm font-medium text-amber hover:bg-amber/10"
        >
          {{ $t("bing.reconnect") }}
        </a>
      </AppCapabilityGate>
    </div>

    <RhFilterBar class="mt-[26px]">
      <AppSourceSwitch v-model="source" :available="bingAvailable" />
      <RhSearchField
        v-model="search"
        :label="$t('searchConsole.groups.filter')"
      />
      <AppPrototypeSelectFilter
        :label="$t('detail.common.country')"
        :model-value="performanceFilters.country"
        :options="countryOptions"
        @update:model-value="updatePerformanceFilters({ country: $event })"
      />
      <template v-if="weeksText" #actions>
        <RhChip>{{ weeksText }}</RhChip>
      </template>
    </RhFilterBar>
    <p
      v-if="notice"
      class="mt-3 text-sm text-fg-2"
      role="status"
      data-bing-notice
    >
      {{ $t(notice) }}
    </p>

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
        {{ $t("searchConsole.loadFailed") }}
      </p>
    </RhCard>
    <!-- Also while refreshing after a click: removing the card would drop the
         keyboard focus. A new period starts with an empty list. -->
    <AppCapabilityGate
      v-else-if="suggestions.length > 0"
      capability="project.write"
    >
      <RhCard
        class="mt-3.5"
        :title="$t('searchConsole.groups.suggestions')"
        :subtitle="$t('searchConsole.groups.suggestionsSubtitle')"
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
              {{
                $t("searchConsole.groups.suggestionCounts", {
                  keywords: formatInt(suggestion.matchedQueryCount, locale),
                  clicks: formatInt(suggestion.clicks, locale),
                })
              }}
            </span>
            <Icon
              name="lucide:plus"
              class="size-3.5 text-fg"
              aria-hidden="true"
            />
          </button>
        </div>
      </RhCard>
    </AppCapabilityGate>

    <!-- No sum: a query can belong to several groups. -->
    <RhListTable
      class="mt-3.5"
      :columns="groupColumns"
      :rows="groupRows"
      :state="tableState"
      :reset-key="`${filterQueryString}|${search}|${source}`"
      :row-to="rowDestination"
      :sort-value-for="sortValueFor"
      :initial-sort="{ columnKey: 'clicks', direction: 'desc' }"
      :empty-text="emptyText"
      :labels="listLabels"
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
            :locale="locale"
          />
        </div>
      </template>
      <template #cell-impressions="{ row }">
        <div class="flex flex-col items-end leading-tight">
          <span>{{ row.impressions }}</span>
          <AppRankDeltaCell
            v-if="row.impressionsDelta"
            :change="row.impressionsDelta as number"
            :locale="locale"
          />
        </div>
      </template>
      <template #cell-trend="{ row }">
        <AppRankDeltaCell :change="row.trend as number" :locale="locale" />
      </template>
    </RhListTable>
  </div>
</template>
