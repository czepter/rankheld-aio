<script setup lang="ts">
import type { QueryRow } from "~/composables/useProjectData";
import type {
  KeywordGroupDetailResponse,
  KeywordGroupRuleInput,
} from "~~/shared/types/keyword-groups";
import { chartNeedsMetricSwitch, linkKpisToChart } from "~/utils/kpi-select";
import type { RhFact, RhKpiItem } from "~/utils/rh-types";
import {
  DETAIL_SPLIT_CLASS,
  formatAveragePosition,
  formatCount,
  formatPercentNumber,
  urlPath,
} from "~/utils/detail-format";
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
import { queryLabel } from "~/utils/query-label";
import { countRuleRows, ruleRows } from "~/utils/rule-rows";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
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
      `project-group-detail:${projectId}:${groupId}:${filterQueryString.value}`,
  ),
  () =>
    $fetch<KeywordGroupDetailResponse>(
      `${base}/groups/${encodeURIComponent(groupId)}?${filterQueryString.value}`,
      { headers },
    ),
);
/* For the editor's match preview; without them it counts nothing. */
const queryList = useAsyncData(
  computed(() => `detail-gsc-queries:${projectId}:${filterQueryString.value}`),
  () =>
    $fetch<{ queries: QueryRow[] }>(
      `${base}/queries?${filterQueryString.value}`,
      { headers },
    ),
);
await Promise.all([detailRequest, queryList]);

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
        ? "detail.group.notFoundTitle"
        : "detail.group.title",
    ),
);
useHead({ title: () => title.value });

const listPath = computed(() =>
  localePath(
    `/project/${projectId}/search-console/groups?${filterQueryString.value}`,
  ),
);
const crumbs = computed(() => [
  {
    label: "Search Console",
    to: localePath(
      `/project/${projectId}/search-console?${filterQueryString.value}`,
    ),
  },
  { label: t("detail.group.crumbKeywordGroups"), to: listPath.value },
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
  const count = formatCount(group.value.matchedQueryCount, locale.value);
  return detail.value?.capped ? `≥ ${count}` : count;
});

const hasMembers = computed(() => (detail.value?.members.length ?? 0) > 0);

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
      value: formatCount(current.clicks, locale.value),
      ...percentChange(deltas.clicks, locale.value),
    },
    {
      key: "impressions",
      label: t("detail.metrics.impressions"),
      value: formatCount(current.impressions, locale.value),
      ...percentChange(deltas.impressions, locale.value),
    },
    {
      key: "ctr",
      label: t("detail.metrics.ctr"),
      value: formatPercentNumber(current.ctr, locale.value),
      unit: "%",
      ...pointChange(t, deltas.ctr, locale.value),
    },
    {
      key: "position",
      label: t("detail.metrics.avgPosition"),
      value: formatAveragePosition(current.position, locale.value),
      ...(current.position === null
        ? {}
        : positionChange(t, deltas.position, locale.value)),
    },
    {
      key: "pages",
      label: t("detail.group.kpi.pages"),
      value: formatCount(coverage.pageCount, locale.value),
      change: t("detail.group.kpi.inTop10", {
        count: formatCount(coverage.top10Count, locale.value),
      }),
      tone: "neutral",
    },
  ];
  if (coverage.bestPosition !== null) {
    items.push({
      key: "bestPosition",
      label: t("detail.group.kpi.bestPosition"),
      value: formatAveragePosition(coverage.bestPosition, locale.value),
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
      "detail.group.chartQueries",
      { count: memberCount.value },
      group.value?.matchedQueryCount ?? 0,
    ),
    locale.value,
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
  (detail.value?.members ?? []).map((member) => ({
    ...member,
    name: queryLabel(t, member.query),
    to: member.id
      ? localePath(
          `${projectKeywordQueryPath(projectId, member)}?${filterQueryString.value}`,
        )
      : undefined,
  })),
);

const topPages = computed(() =>
  [...(detail.value?.pages ?? [])]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 3),
);

const coverageFacts = computed<RhFact[]>(() =>
  detail.value && hasMembers.value
    ? groupCoverageFacts(t, detail.value.coverage, locale.value)
    : [],
);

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

const saveGroup = (payload: {
  name: string;
  rules: KeywordGroupRuleInput[];
}) => {
  const groupApiPath: string = `${base}/groups/${encodeURIComponent(groupId)}`;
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
          {{ $t("detail.group.chips.queries", group.matchedQueryCount) }}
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
            @created="notes.refresh()"
          />
          <RhButton variant="secondary" @click="openForm">
            <Icon name="lucide:filter" class="size-4" aria-hidden="true" />
            {{ $t("detail.rules.editTitle") }}
          </RhButton>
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
      :message="$t('detail.group.notFound')"
      :link-to="listPath"
      :link-label="$t('detail.group.backToList')"
    />
    <template v-else-if="detail && group">
      <AppDetailRuleDrawer v-model:open="drawerOpen">
        <AppKeywordGroupForm
          variant="drawer"
          :queries="queryList.data.value?.queries ?? []"
          :preview-unavailable="!queryList.data.value"
          :initial="group"
          :submitting="submitting"
          :error-message="formError"
          @submit="saveGroup"
          @cancel="drawerOpen = false"
        />
      </AppDetailRuleDrawer>

      <p
        v-if="detail.capped"
        class="mb-[22px] rounded-md bg-amber-bg px-4 py-2.5 text-[13.5px] text-amber"
      >
        {{
          $t("detail.group.cappedQueries", {
            count: formatCount(detail.members.length, locale),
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
        :message="$t('detail.group.noQueries')"
      >
        <RhButton variant="secondary" class="mt-3" @click="openForm">
          {{ $t("detail.rules.editTitle") }}
        </RhButton>
      </AppDetailState>

      <div :class="DETAIL_SPLIT_CLASS">
        <AppGroupMemberTable
          :title="$t('detail.group.queriesTitle')"
          :name-label="$t('detail.group.query')"
          :empty-text="$t('detail.group.noQueries')"
          :rows="members"
        />
        <div class="min-w-0 space-y-[34px]">
          <AppDetailRules :rows="rules" @edit="openForm" />
          <RhRowList
            v-if="topPages.length > 0"
            :title="$t('detail.group.topPages')"
          >
            <RhRow
              v-for="page in topPages"
              :key="page.url"
              :to="pageLink(page)"
              :primary="urlPath(page.url)"
              :secondary="
                $t(
                  'detail.group.clicks',
                  { clicks: formatCount(page.clicks, locale) },
                  page.clicks,
                )
              "
              mono
            />
          </RhRowList>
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
            :endpoint="`${base}/groups/${encodeURIComponent(groupId)}`"
            :back-to="listPath"
          />
        </div>
      </div>
    </template>
  </AppDetailPage>
</template>
