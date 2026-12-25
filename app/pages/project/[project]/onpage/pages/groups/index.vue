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
  knownChange,
  largest,
  positionSortValue,
  readyCount,
} from "~/utils/rh-list";
import { fullStop, rangeLabel } from "~/utils/search-console-section";
import { sectionState } from "~/utils/section-state";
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
  PageGroupListResponse,
  PageGroupRuleInput,
} from "~~/shared/types/page-groups";

// Vue's ESLint template parser reads a bare `|` in a template as a filter.
type NullableNumber = number | null;

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.onpage.pageGroups",
});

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
const { pages, pagesStatus } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);
const pagesState = computed(() => sectionState(pagesStatus.value, pages.value));
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const groupsKey = computed(
  () => `project-page-groups:${projectId}:${filterQueryString.value}`,
);
const {
  data: groupsData,
  status: groupsStatus,
  refresh: refreshGroups,
} = await useAsyncData(
  groupsKey,
  () =>
    $fetch<PageGroupListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-groups?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }), watch: [filterQueryString] },
);

const groups = computed(() => groupsData.value.groups);
const groupsState = computed(() =>
  sectionState(groupsStatus.value, groupsData.value),
);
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
    `${readyCount(groupsState.value, groups.value.length)} Seitengruppen ${rangeLabel(performanceFilters.value)}`,
  ),
);

const emptyText = computed(() =>
  emptyRowsText({
    loaded: groups.value.length,
    noData: "Keine Seitengruppen.",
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
    `/project/${projectId}/onpage/pages/groups/${encodeURIComponent(group.id)}?${filterQueryString.value}`,
  );

const maxClicks = computed(() =>
  largest(groups.value.map((group) => group.clicks)),
);

const groupRows = computed(() =>
  filteredGroups.value.map((group) => ({
    name: group.name,
    rulesSort: group.ruleCount,
    pagesSort: group.matchedPageCount,
    clicksSort: group.clicks,
    clicksShare: barPercent(group.clicks, maxClicks.value),
    impressionsSort: group.impressions,
    ctrSort: group.ctr,
    positionSort: positionSortValue(group.position),
    rules: formatInt(group.ruleCount),
    pages: group.capped
      ? `≥ ${formatInt(group.matchedPageCount)}`
      : formatInt(group.matchedPageCount),
    clicks: formatInt(group.clicks),
    impressions: formatInt(group.impressions),
    ctr: formatPct(group.ctr),
    position: formatOptionalPosition(group.position),
    trend: knownChange(group.change),
    to: groupPath(group),
  })),
);

const groupColumns = [
  { key: "name", label: "Seitengruppe", clip: true },
  { key: "rules", label: "Regeln", align: "right" as const },
  { key: "pages", label: "Seiten", align: "right" as const },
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

const closeForm = () => {
  formOpen.value = false;
  formError.value = null;
};

const createGroup = async (payload: {
  name: string;
  rules: PageGroupRuleInput[];
}) => {
  submitting.value = true;
  formError.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/page-groups`, {
      method: "POST",
      body: payload,
    });
    closeForm();
    await refreshGroups();
  } catch (error) {
    formError.value = resolveGroupErrorMessage(error);
  } finally {
    submitting.value = false;
  }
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
    return "Eine Seitengruppe mit diesem Namen existiert bereits.";
  }
  return "Die Seitengruppe konnte nicht gespeichert werden.";
}
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader title="Seitengruppen" :description="description">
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
        <AppCapabilityGate capability="project.write" label="Seitengruppe">
          <RhButton :aria-expanded="formOpen" @click="formOpen = !formOpen">
            <Icon name="lucide:plus" class="size-3.5" aria-hidden="true" />
            Seitengruppe
          </RhButton>
        </AppCapabilityGate>
      </template>
    </RhPageHeader>

    <RhFilterBar class="mt-[26px]">
      <RhSearchField v-model="search" label="Seitengruppe filtern" />
      <AppPrototypeSelectFilter
        label="Land"
        :model-value="performanceFilters.country"
        :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
        @update:model-value="updatePerformanceFilters({ country: $event })"
      />
    </RhFilterBar>

    <AppPageGroupForm
      v-if="formOpen"
      class="mt-3.5"
      :pages="pages"
      :preview-state="pagesState"
      :submitting="submitting"
      :error-message="formError"
      @submit="createGroup"
      @cancel="closeForm"
    />

    <!-- No sum: a page can belong to several groups. -->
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
        <RhBarCell
          :value="String(row.clicks)"
          :percent="Number(row.clicksShare)"
        />
      </template>
      <template #cell-trend="{ row }">
        <AppRankDeltaCell :change="row.trend as NullableNumber" />
      </template>
    </RhListTable>
  </div>
</template>
