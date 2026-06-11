<script setup lang="ts">
import { computed, ref } from "vue";

import { projectPagePath } from "~/utils/project-page-paths";
import {
  displayUrl,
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
  PageGroupDetailResponse,
  PageGroupRuleInput,
} from "~~/shared/types/page-groups";

definePageMeta({ middleware: "auth", layout: "app", title: "Seitengruppe" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const groupId = route.params.groupId as string;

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

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const emptyDetail = (): PageGroupDetailResponse => ({
  group: null,
  pages: [],
  capped: false,
  bestPage: null,
});

const detailKey = computed(
  () => `project-page-group:${projectId}:${groupId}:${filterQueryString.value}`,
);
const { data, refresh } = await useAsyncData(
  detailKey,
  () =>
    $fetch<PageGroupDetailResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-groups/${encodeURIComponent(groupId)}?${filterQueryString.value}`,
      fetchOptions,
    ),
  { default: emptyDetail, watch: [filterQueryString] },
);

const { pages: projectPages } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);

const group = computed(() => data.value.group);
const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Seiten", to: localePath(`/project/${projectId}/pages?${filterQueryString.value}`) },
  {
    label: "Seitengruppen",
    to: localePath(`/project/${projectId}/pages/groups?${filterQueryString.value}`),
  },
  { label: group.value?.name ?? "Seitengruppe" },
]);

const tabs = computed(() => [
  { label: "Übersicht", to: localePath(`/project/${projectId}?${filterQueryString.value}`) },
  {
    label: "Suchanfragen",
    to: localePath(`/project/${projectId}/queries?${filterQueryString.value}`),
  },
  { label: "Gruppen", to: localePath(`/project/${projectId}/groups?${filterQueryString.value}`) },
  { label: "Seiten", to: localePath(`/project/${projectId}/pages?${filterQueryString.value}`) },
  {
    label: "Seitengruppen",
    to: localePath(`/project/${projectId}/pages/groups?${filterQueryString.value}`),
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

const pageRows = computed(() =>
  data.value.pages.map((page) => ({
    page: page.title ?? displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    ctr: formatPct(page.ctr),
    position: formatOptionalPosition(page.position),
    trend: page.change === null || page.change === undefined ? "—" : `${page.change >= 0 ? "+" : ""}${page.change}`,
    to: localePath(`${projectPagePath(projectId, page)}?${filterQueryString.value}`),
  })),
);

const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Trend", align: "right" as const },
];

const rowDestination = (row: Record<string, string | number>) =>
  typeof row.to === "string" ? row.to : undefined;

const editing = ref(false);
const submitting = ref(false);
const formError = ref<string | null>(null);

const updateGroup = async (payload: {
  name: string;
  rules: PageGroupRuleInput[];
}) => {
  submitting.value = true;
  formError.value = null;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/page-groups/${encodeURIComponent(groupId)}`,
      { method: "PUT", body: payload },
    );
    editing.value = false;
    await refresh();
  } catch {
    formError.value = "Die Seitengruppe konnte nicht gespeichert werden.";
  } finally {
    submitting.value = false;
  }
};

const deleteGroup = async () => {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/page-groups/${encodeURIComponent(groupId)}`,
    { method: "DELETE" },
  );
  await navigateTo(
    localePath(`/project/${projectId}/pages/groups?${filterQueryString.value}`),
  );
};
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="group?.name ?? 'Seitengruppe'" :crumbs="crumbs">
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
      <div class="grid grid-cols-2 gap-0 overflow-hidden rounded-md border border-border md:grid-cols-5">
        <AppMetricCard label="Seiten" :value="formatInt(group?.matchedPageCount ?? 0)" />
        <AppMetricCard label="Klicks" :value="formatInt(group?.clicks ?? 0)" />
        <AppMetricCard label="Impressionen" :value="formatInt(group?.impressions ?? 0)" />
        <AppMetricCard label="CTR" :value="formatPct(group?.ctr ?? 0)" />
        <AppMetricCard label="Ø Position" :value="formatOptionalPosition(group?.position)" />
      </div>

      <AppPageGroupForm
        v-if="editing && group"
        :pages="projectPages"
        :initial="group"
        :submitting="submitting"
        :error-message="formError"
        @submit="updateGroup"
        @cancel="editing = false"
      />

      <AppPrototypeToolbar>
        <template #actions>
          <Button variant="outline" @click="editing = !editing">
            <Icon name="lucide:pencil" class="mr-1 size-3.5" aria-hidden="true" />
            Bearbeiten
          </Button>
          <Button variant="outline" @click="deleteGroup">
            <Icon name="lucide:trash-2" class="mr-1 size-3.5" aria-hidden="true" />
            Löschen
          </Button>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="pageColumns"
          :rows="pageRows"
          :row-to="rowDestination"
          empty-text="Keine passenden Seiten gefunden."
        />
      </div>
    </section>
  </div>
</template>
