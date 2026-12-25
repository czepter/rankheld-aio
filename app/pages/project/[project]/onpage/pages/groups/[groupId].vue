<script setup lang="ts">
import type { ProjectPageListItem } from "~/composables/useProjectData";
import type {
  PageGroupDetailResponse,
  PageGroupRuleInput,
} from "~~/shared/types/page-groups";
import { chartNeedsMetricSwitch, linkKpisToChart } from "~/utils/kpi-select";
import type { RhFact, RhKpiItem } from "~/utils/rh-types";
import {
  DETAIL_SPLIT_CLASS,
  formatAveragePosition,
  formatCount,
  formatPercentNumber,
  urlPath,
} from "~~/shared/utils/detail-format";
import {
  groupCoverageFacts,
  groupSaveErrorKey,
} from "~/utils/group-detail-model";
import { searchTrendMetrics } from "~/utils/detail-trend";
import {
  percentChange,
  pointChange,
  positionChange,
} from "~/utils/keyword-detail-model";
import {
  normalizeProjectPerformanceFilters,
  translatedCountryOptions,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
  type ProjectPerformanceFilterQuery,
  type ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import { projectPagePath } from "~/utils/project-page-paths";
import { displayUrl } from "~/utils/prototype-format";
import { countRuleRows, ruleRows } from "~/utils/rule-rows";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "detail.pageGroup.title",
});

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const groupId = route.params.groupId as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const filterQueryString = computed(() =>
  new URLSearchParams(
    projectPerformanceFiltersToQuery(performanceFilters.value),
  ).toString(),
);

const detailRequest = useAsyncData(
  computed(
    () =>
      `project-page-group:${projectId}:${groupId}:${filterQueryString.value}`,
  ),
  () =>
    $fetch<PageGroupDetailResponse>(
      `${base}/page-groups/${encodeURIComponent(groupId)}?${filterQueryString.value}`,
      { headers },
    ),
);
/* For the editor's match preview; without them it counts nothing. */
const pageList = useAsyncData(
  computed(() => `detail-group-pages:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<{ pages: ProjectPageListItem[] }>(
      `${base}/pages?${filterQueryString.value}`,
      { headers },
    ),
);
await Promise.all([detailRequest, pageList]);

const detail = computed(() => detailRequest.data.value ?? null);
const group = computed(() => detail.value?.group ?? null);

const state = computed(() => {
  if (group.value) return "ready";
  const error = detailRequest.error.value as { statusCode?: number } | null;
  if (error) return error.statusCode === 404 ? "notfound" : "error";
  return detail.value ? "notfound" : "loading";
});
const busy = computed(
  () => state.value === "ready" && detailRequest.status.value === "pending",
);

const title = computed(
  () =>
    group.value?.name ??
    t(
      state.value === "notfound"
        ? "detail.pageGroup.notFoundTitle"
        : "detail.pageGroup.title",
    ),
);
useHead({ title: () => title.value });

const listPath = computed(() =>
  localePath(
    `/project/${projectId}/onpage/pages/groups?${filterQueryString.value}`,
  ),
);
const crumbs = computed(() => [
  {
    label: "OnPage",
    to: localePath(`/project/${projectId}/onpage?${filterQueryString.value}`),
  },
  { label: t("detail.pageGroup.crumbGroups"), to: listPath.value },
]);

const updatePerformanceFilters = async (
  next: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      ...projectPerformanceFiltersToQuery({
        ...performanceFilters.value,
        ...next,
      }),
    },
  });
};

const rules = computed(() =>
  group.value ? ruleRows(group.value.ruleTree, group.value.rules) : [],
);

const memberCount = computed(() => {
  if (!group.value) return "";
  const count = formatCount(group.value.matchedPageCount);
  return detail.value?.capped ? `≥ ${count}` : count;
});

const memberPages = computed(() => detail.value?.pages ?? []);
const hasMembers = computed(() => memberPages.value.length > 0);
/* A note made here is linked to the pages of the group. */
const memberUrls = computed(() => memberPages.value.map((page) => page.url));

const pageLink = (page: { id: string; url: string }) =>
  page.id
    ? localePath(
        `${projectPagePath(projectId, page)}?${filterQueryString.value}`,
      )
    : undefined;

const baseKpis = computed<RhKpiItem[]>(() => {
  const value = detail.value;
  const current = group.value;
  /* A group without members has no numbers, only zeros. */
  if (!value || !current || !hasMembers.value) return [];
  const { coverage, deltas } = value;
  const items: RhKpiItem[] = [
    {
      key: "clicks",
      label: t("detail.metrics.clicks"),
      value: formatCount(current.clicks),
      ...percentChange(deltas.clicks),
    },
    {
      key: "impressions",
      label: t("detail.metrics.impressions"),
      value: formatCount(current.impressions),
      ...percentChange(deltas.impressions),
    },
    {
      key: "ctr",
      label: t("detail.metrics.ctr"),
      value: formatPercentNumber(current.ctr),
      unit: "%",
      ...pointChange(t, deltas.ctr),
    },
    {
      key: "position",
      label: t("detail.metrics.avgPosition"),
      value: formatAveragePosition(current.position),
      ...(current.position === null ? {} : positionChange(t, deltas.position)),
    },
    {
      key: "pages",
      label: t("detail.group.kpi.pages"),
      value: memberCount.value,
      change: t("detail.group.kpi.inTop10", {
        count: formatCount(coverage.top10Count),
      }),
      tone: "neutral",
    },
  ];
  if (coverage.bestPosition !== null) {
    items.push({
      key: "bestPosition",
      label: t("detail.group.kpi.bestPosition"),
      value: formatAveragePosition(coverage.bestPosition),
      change: value.bestPage ? urlPath(value.bestPage.url) : null,
      tone: "neutral",
    });
  }
  return items;
});

const chartMetric = ref<string | null>("clicks");
const chartMetrics = computed(() =>
  searchTrendMetrics(
    t,
    detail.value?.trend ?? [],
    t(
      "detail.pageGroup.chartPages",
      { count: memberCount.value },
      group.value?.matchedPageCount ?? 0,
    ),
  ),
);
const chartKeys = computed(() => chartMetrics.value.map((m) => m.key));
const kpis = computed(() => linkKpisToChart(baseKpis.value, chartKeys.value));
const metricSwitch = computed(() =>
  chartNeedsMetricSwitch(chartKeys.value, kpis.value),
);

const notes = useDetailNotes(projectId, () => ({
  startDate: performanceFilters.value.startDate,
  endDate: performanceFilters.value.endDate,
}));

const members = computed(() =>
  memberPages.value.map((page) => ({
    ...page,
    name: page.title?.trim() || displayUrl(page.url),
    detail: urlPath(page.url),
    to: pageLink(page),
  })),
);

const coverageFacts = computed<RhFact[]>(() => {
  const value = detail.value;
  if (!value || !hasMembers.value) return [];
  const facts = groupCoverageFacts(t, value.coverage);
  if (value.bestPage) {
    facts.push({
      key: "bestPage",
      label: t("detail.pageGroup.bestPage"),
      value: urlPath(value.bestPage.url),
      title: value.bestPage.url,
      to: pageLink(value.bestPage),
    });
  }
  return facts;
});

/* ── Editing ─────────────────────────────────────────────────────────── */

const {
  drawerOpen,
  submitting,
  formError,
  openDrawer: openForm,
  saveRules,
} = useRuleDrawer({
  reload: () => detailRequest.refresh(),
  errorText: (error) => t(groupSaveErrorKey(error)),
});

const saveGroup = (payload: { name: string; rules: PageGroupRuleInput[] }) => {
  const groupApiPath: string = `${base}/page-groups/${encodeURIComponent(groupId)}`;
  return saveRules(() =>
    $fetch(groupApiPath, { method: "PUT", body: payload }),
  );
};
</script>

<template>
  <AppDetailPage :busy="busy">
    <RhDetailHeader :crumbs="crumbs" :title="title">
      <template v-if="group" #chips>
        <RhChip>
          <b class="font-medium text-fg">{{ memberCount }}</b>
          {{ $t("detail.pageGroup.pages", group.matchedPageCount) }}
        </RhChip>
        <RhChip>
          {{
            rules.length > 0
              ? $t(
                  "detail.group.chips.ruleBased",
                  { count: countRuleRows(rules) },
                  countRuleRows(rules),
                )
              : $t("detail.group.chips.manual")
          }}
        </RhChip>
      </template>
      <template #actions>
        <AppPrototypeDateRangeFilter
          :label="$t('detail.common.period')"
          :compare="performanceFilters.compare"
          :date-range="{
            start: performanceFilters.startDate,
            end: performanceFilters.endDate,
          }"
          :options="PROJECT_PERFORMANCE_PERIOD_OPTIONS"
          @update:filters="updatePerformanceFilters"
        />
        <AppPrototypeSelectFilter
          :label="$t('detail.common.country')"
          :model-value="performanceFilters.country"
          :options="translatedCountryOptions($t)"
          @update:model-value="updatePerformanceFilters({ country: $event })"
        />
        <template v-if="group">
          <AppDetailNoteAction
            :project-id="projectId"
            :pages="memberUrls"
            @created="notes.refresh()"
          />
          <AppCapabilityGate
            capability="project.write"
            :label="$t('detail.rules.editTitle')"
          >
            <RhButton variant="secondary" @click="openForm">
              <Icon name="lucide:filter" class="size-4" aria-hidden="true" />
              {{ $t("detail.rules.editTitle") }}
            </RhButton>
          </AppCapabilityGate>
        </template>
      </template>
    </RhDetailHeader>

    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="state === 'error'"
      kind="error"
      @retry="detailRequest.refresh()"
    />
    <AppDetailState
      v-else-if="state === 'notfound'"
      kind="notfound"
      :message="$t('detail.pageGroup.notFound')"
      :link-to="listPath"
      :link-label="$t('detail.pageGroup.backToList')"
    />
    <template v-else-if="detail && group">
      <AppCapabilityGate capability="project.write">
        <AppDetailRuleDrawer v-model:open="drawerOpen">
          <AppPageGroupForm
            variant="drawer"
            :pages="pageList.data.value?.pages ?? []"
            :preview-unavailable="!pageList.data.value"
            :initial="group"
            :submitting="submitting"
            :error-message="formError"
            @submit="saveGroup"
            @cancel="drawerOpen = false"
          />
        </AppDetailRuleDrawer>
      </AppCapabilityGate>

      <p
        v-if="detail.capped"
        class="mb-[22px] rounded-md bg-amber-bg px-4 py-2.5 text-[13.5px] text-amber"
      >
        {{
          $t("detail.pageGroup.capped", {
            count: formatCount(memberPages.length),
          })
        }}
      </p>

      <RhDetailKpiStrip v-model:selected="chartMetric" :items="kpis">
        <AppDetailChartCard
          v-model:metric="chartMetric"
          :metric-switch="metricSwitch"
          :metrics="chartMetrics"
          :start-date="performanceFilters.startDate"
          :end-date="performanceFilters.endDate"
          :marks="notes.marks.value"
          :loading="busy"
        />
      </RhDetailKpiStrip>
      <AppDetailState
        v-if="!hasMembers"
        kind="empty"
        :message="$t('detail.pageGroup.noPages')"
      >
        <AppCapabilityGate capability="project.write">
          <RhButton variant="secondary" class="mt-3" @click="openForm">
            {{ $t("detail.rules.editTitle") }}
          </RhButton>
        </AppCapabilityGate>
      </AppDetailState>

      <div :class="DETAIL_SPLIT_CLASS">
        <AppGroupMemberTable
          :title="$t('detail.pageGroup.tableTitle')"
          :name-label="$t('detail.pageGroup.page')"
          :empty-text="$t('detail.pageGroup.noPages')"
          :rows="members"
        />
        <div class="min-w-0 space-y-[34px]">
          <AppDetailRules :rows="rules" @edit="openForm" />
          <RhRowList
            v-if="coverageFacts.length > 0"
            :title="$t('detail.group.coverage')"
          >
            <RhFacts :items="coverageFacts" />
          </RhRowList>
          <AppDetailNotes
            :project-id="projectId"
            :notes="notes.notes.value"
            :marks="notes.marks.value"
            :failed="notes.failed.value"
            @changed="notes.refresh()"
          />
          <AppDetailDeleteGroup
            :name="group.name"
            :endpoint="`${base}/page-groups/${encodeURIComponent(groupId)}`"
            :back-to="listPath"
          />
        </div>
      </div>
    </template>
  </AppDetailPage>
</template>
