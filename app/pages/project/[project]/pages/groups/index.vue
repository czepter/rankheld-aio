<script setup lang="ts">
import { computed, ref } from "vue";

import { projectPagePath } from "~/utils/project-page-paths";
import {
  formatInt,
  formatOptionalPosition,
  formatPct,
} from "~/utils/prototype-format";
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

definePageMeta({ middleware: "auth", layout: "app", title: "Seitengruppen" });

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
const performancePath = (path: string) =>
  localePath(`${path}?${filterQueryString.value}`);

const { pages } = await useProjectData(projectId, normalizedFilterQuery);
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const groupsKey = computed(
  () => `project-page-groups:${projectId}:${filterQueryString.value}`,
);
const { data: groupsData, refresh: refreshGroups } = await useAsyncData(
  groupsKey,
  () =>
    $fetch<PageGroupListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-groups?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }), watch: [filterQueryString] },
);

const groups = computed(() => groupsData.value.groups);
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
  { label: "Seiten", to: performancePath(`/project/${projectId}/pages`) },
  { label: "Seitengruppen" },
]);

const tabs = computed(() => [
  { label: "Übersicht", to: performancePath(`/project/${projectId}`) },
  {
    label: "Suchanfragen",
    to: performancePath(`/project/${projectId}/queries`),
  },
  { label: "Gruppen", to: performancePath(`/project/${projectId}/groups`) },
  { label: "Seiten", to: performancePath(`/project/${projectId}/pages`) },
  {
    label: "Seitengruppen",
    to: performancePath(`/project/${projectId}/pages/groups`),
    active: true,
  },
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

const groupPath = (group: { id: string }) =>
  localePath(
    `/project/${projectId}/pages/groups/${encodeURIComponent(group.id)}?${filterQueryString.value}`,
  );

const groupRows = computed(() =>
  filteredGroups.value.map((group) => ({
    name: group.name,
    rules: formatInt(group.ruleCount),
    pages: group.capped
      ? `≥ ${formatInt(group.matchedPageCount)}`
      : formatInt(group.matchedPageCount),
    clicks: formatInt(group.clicks),
    impressions: formatInt(group.impressions),
    ctr: formatPct(group.ctr),
    position: formatOptionalPosition(group.position),
    trend: group.change === null ? "—" : `${group.change >= 0 ? "+" : ""}${group.change}`,
    to: groupPath(group),
  })),
);

const groupColumns = [
  { key: "name", label: "Seitengruppe" },
  { key: "rules", label: "Regeln", align: "right" as const },
  { key: "pages", label: "Seiten", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Trend", align: "right" as const },
];

const rowDestination = (row: Record<string, string | number>) =>
  typeof row.to === "string" ? row.to : undefined;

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
  const data = (error as { data?: { statusMessage?: string; message?: string } })
    ?.data;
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
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Seitengruppen" :crumbs="crumbs">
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

    <AppPrototypeTabs :tabs="tabs" />

    <section class="prototype-content space-y-4">
      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="page-group-search" class="sr-only">
              Seitengruppe filtern
            </label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="page-group-search"
              v-model="search"
              type="search"
              placeholder="Seitengruppe filtern"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>
        <template #actions>
          <Button @click="formOpen = !formOpen">
            <Icon name="lucide:plus" class="mr-1 size-3.5" aria-hidden="true" />
            Seitengruppe
          </Button>
        </template>
      </AppPrototypeToolbar>

      <AppPageGroupForm
        v-if="formOpen"
        :pages="pages"
        :submitting="submitting"
        :error-message="formError"
        @submit="createGroup"
        @cancel="closeForm"
      />

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="groupColumns"
          :rows="groupRows"
          :row-to="rowDestination"
          empty-text="Keine Seitengruppen gefunden."
        />
      </div>
    </section>
  </div>
</template>
