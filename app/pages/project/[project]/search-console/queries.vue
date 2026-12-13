<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import {
  displayProjectRelativeUrl,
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
  QUERY_LIST_CAP,
  readyCount,
  sumOf,
} from "~/utils/rh-list";
import { combineStates, sectionState } from "~/utils/section-state";
import { queryView, rangeLabel } from "~/utils/search-console-section";
import {
  projectKeywordQueryPath,
  type ProjectKeywordQueryPathRow,
} from "~~/shared/utils/project-keyword-query-paths";
import { projectKeywordGroupPath } from "~~/shared/utils/keyword-group-paths";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  candidateMatchesRuleNodes,
  isKeywordGroupRuleMode,
  type KeywordGroupRuleTreeNode,
} from "~~/shared/utils/keyword-group-match";
import type {
  KeywordGroupListResponse,
  KeywordGroupMutationResponse,
  KeywordGroupRuleInput,
  KeywordGroupRuleNodeDto,
} from "~~/shared/types/keyword-groups";
import type {
  ProjectPerformanceFilterQuery,
  ProjectPerformanceFilters,
} from "~/utils/project-performance-filters";
import {
  DEFAULT_PROJECT_PERFORMANCE_FILTERS,
  normalizeProjectPerformanceFilters,
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS,
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
} from "~/utils/project-performance-filters";
import { targetStatusLabel } from "~/utils/project-keyword-target-pages";
import {
  groupSaveErrorMessage,
  saveAsGroupDraft,
  type KeywordGroupPrefill,
} from "~/utils/save-as-group";
import { downloadFile } from "~/utils/download-file";
import {
  gscQueriesTable,
  gscQueryGroupsTable,
} from "~~/shared/exports/search-console";
import {
  exportFileName,
  serializeCsv,
  type ExportTable,
} from "~~/shared/utils/table-export";

// Vue's ESLint template parser reads a bare `|` in a template as a filter.
type NullableNumber = number | null;

definePageMeta({ middleware: "auth", layout: "app", title: "Suchanfragen" });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const performanceFilters = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);
const visiblePerformanceFilterQuery = (
  filters: Partial<ProjectPerformanceFilters>,
) => {
  const query = projectPerformanceFiltersToQuery({
    ...performanceFilters.value,
    ...filters,
    searchType: DEFAULT_PROJECT_PERFORMANCE_FILTERS.searchType,
    device: DEFAULT_PROJECT_PERFORMANCE_FILTERS.device,
  });

  return {
    country: query.country,
    startDate: query.startDate,
    endDate: query.endDate,
    compare: query.compare,
  };
};
const normalizedFilterQuery = computed(() => visiblePerformanceFilterQuery({}));
const { queries, queriesStatus, projects } = await useProjectData(
  projectId,
  normalizedFilterQuery,
);
const projectDomain = computed(
  () => projects.value.find((item) => item.id === projectId)?.domain ?? null,
);
const queriesState = computed(() =>
  sectionState(queriesStatus.value, queries.value),
);
/* A list at the endpoint's cap is a part of the whole, never the whole. */
const capped = computed(() => queries.value.length >= QUERY_LIST_CAP);

const search = ref("");

/* Set by the links of the overview; the URL stays the source of truth. */
const activeView = computed(() =>
  queryView(
    Array.isArray(route.query.view) ? route.query.view[0] : route.query.view,
  ),
);

const clearView = () =>
  router.replace({ query: { ...route.query, view: undefined } });

const filtered = computed(() => {
  const term = search.value.toLowerCase();
  const view = activeView.value;
  const rows = queries.value.filter(
    (q) =>
      (!term || q.query.toLowerCase().includes(term)) &&
      (!view || view.matches(q)),
  );
  return view?.sort ? [...rows].sort(view.sort) : rows;
});

const description = computed(() => {
  const count = readyCount(queriesState.value, queries.value.length);
  const subject =
    queriesState.value === "ready" && capped.value
      ? `Top ${QUERY_LIST_CAP} Suchanfragen`
      : `${count} Suchanfragen`;
  return `${subject} ${rangeLabel(performanceFilters.value)}.`;
});

const filterQueryString = computed(() =>
  new URLSearchParams(normalizedFilterQuery.value).toString(),
);

const updatePerformanceFilters = async (
  nextFilters: Partial<ProjectPerformanceFilters>,
) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      period: undefined,
      searchType: undefined,
      device: undefined,
      ...visiblePerformanceFilterQuery(nextFilters),
    },
  });
};

const updatePerformanceFilter = async (key: "country", value: string) =>
  updatePerformanceFilters({
    [key]: value,
  } as Partial<ProjectPerformanceFilters>);

const keywordPath = (query: ProjectKeywordQueryPathRow) =>
  localePath(
    `${projectKeywordQueryPath(projectId, query)}?${filterQueryString.value}`,
  );

const maxClicks = computed(() => largest(queries.value.map((q) => q.clicks)));

const queryRows = computed(() =>
  filtered.value.map((q, index) => ({
    /* Which entry of `filtered` this is, for the export. */
    index,
    query: q.query,
    isNew: q.isNew ? 1 : 0,
    clicksSort: q.clicks,
    clicksShare: barPercent(q.clicks, maxClicks.value),
    impressionsSort: q.impressions,
    ctrSort: q.ctr,
    positionSort: positionSortValue(q.position),
    /* ISO days sort as text; a missing one sorts first. */
    firstSeenSort: q.firstSeenDate ?? "",
    lastSeenSort: q.lastSeenDate ?? "",
    clicks: formatInt(q.clicks),
    impressions: formatInt(q.impressions),
    ctr: formatPct(q.ctr),
    position: formatOptionalPosition(q.position),
    trend: knownChange(q.change),
    /* As a path: the domain is the same in every row and would fill the
       column. The tooltip has the whole address.
       Not every query has a target page; both target cells then stay empty. */
    targetPage: q.targetPage?.url
      ? displayProjectRelativeUrl(q.targetPage.url, projectDomain.value)
      : "",
    targetPageUrl: q.targetPage?.url ?? "",
    targetStatus: targetStatusLabel(q.targetStatus),
    firstSeen: formatOptionalDate(q.firstSeenDate),
    lastSeen: formatOptionalDate(q.lastSeenDate),
    to: keywordPath(q),
  })),
);

const queryColumns = [
  { key: "query", label: "Suchanfrage", clip: true },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Veränderung (7 T)", align: "right" as const },
  { key: "targetPage", label: "Ziel-Seite", clip: true },
  { key: "targetStatus", label: "Zielstatus" },
  { key: "firstSeen", label: "Erste Daten", align: "right" as const },
  { key: "lastSeen", label: "Letzte Daten", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

/* The cells hold formatted text; the *Sort fields carry the values. */
const sortValueFor = (row: Record<string, TableCellValue>, columnKey: string) =>
  row[`${columnKey}Sort`];

const emptyText = computed(() =>
  emptyRowsText({
    loaded: queries.value.length,
    noData: "Keine Suchanfragen.",
  }),
);

const sumText = (clicks: number) => `Summe ${formatInt(clicks)} Klicks`;

const querySum = computed(() =>
  sumText(sumOf(filtered.value.map((q) => q.clicks))),
);

const totalText = computed(() => {
  if (!capped.value) return null;
  return filtered.value.length === queries.value.length
    ? `Top ${QUERY_LIST_CAP} nach Klicks`
    : `${formatInt(filtered.value.length)} aus den Top ${QUERY_LIST_CAP} nach Klicks`;
});

const resetKey = computed(
  () =>
    `${filterQueryString.value}|${search.value}|${activeView.value?.key ?? ""}`,
);

const dateLabelFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function formatOptionalDate(value: string | null) {
  if (!value) return "Nicht verfügbar";

  const date = new Date(`${value}T00:00:00.000Z`);

  return Number.isNaN(date.getTime())
    ? "Nicht verfügbar"
    : dateLabelFormatter.format(date);
}

const listTable = ref<{
  sortedRows: () => Array<Record<string, TableCellValue>>;
}>();

function download<Row>(table: ExportTable<Row>, rows: Row[]) {
  const project = projects.value.find((item) => item.id === projectId);
  downloadFile(
    new Blob([serializeCsv(table.columns, rows, (key) => t(key))], {
      type: "text/csv;charset=utf-8",
    }),
    exportFileName(
      project?.name ?? "",
      table.key,
      performanceFilters.value.startDate,
      performanceFilters.value.endDate,
      "csv",
    ),
  );
}

/* The table on screen: its filters, its sort, all of its pages. */
function exportCsv() {
  const rows = listTable.value?.sortedRows() ?? [];
  if (groupByEnabled.value) {
    download(
      gscQueryGroupsTable,
      rows.map((row) => ({
        name: String(row.name),
        keywords: Number(row.keywordsSort),
        clicks: Number(row.clicksSort),
        impressions: Number(row.impressionsSort),
        ctr: Math.round(Number(row.ctrSort) * 100) / 100,
        position:
          row.positionSort === positionSortValue(null)
            ? null
            : Math.round(Number(row.positionSort) * 100) / 100,
        change: row.trend as NullableNumber,
      })),
    );
    return;
  }
  download(
    gscQueriesTable,
    rows.map((row) => {
      const q = filtered.value[Number(row.index)]!;
      return {
        query: q.query,
        clicks: q.clicks,
        impressions: q.impressions,
        ctr: q.ctr,
        position: q.position,
        change: knownChange(q.change),
        targetPageUrl: q.targetPage?.url ?? null,
        targetStatus: targetStatusLabel(q.targetStatus),
        firstSeenDate: q.firstSeenDate,
        lastSeenDate: q.lastSeenDate,
      };
    }),
  );
}

const exportState = computed(() =>
  groupByEnabled.value ? groupedState.value : queriesState.value,
);

/* ── "Als Gruppe speichern" ────────────────────────────────────────────── */

const saveGroupDraft = computed(() => saveAsGroupDraft(search.value));
const saveGroupOpen = ref(false);
/* What the dialog was opened with; typing later does not change the form. */
const saveGroupPrefill = ref<KeywordGroupPrefill>();
const saveGroupPending = ref(false);
const saveGroupError = ref<string | null>(null);
let saveGroupOpener: HTMLElement | null = null;

const savePreviewNote = computed(() =>
  capped.value
    ? `unter den Top ${QUERY_LIST_CAP} Suchanfragen nach Klicks`
    : "in dieser Liste",
);

function openSaveGroup(event: Event) {
  const { prefill } = saveGroupDraft.value;
  if (!prefill) return;
  saveGroupOpener = event.currentTarget as HTMLElement | null;
  saveGroupPrefill.value = prefill;
  saveGroupError.value = null;
  saveGroupOpen.value = true;
}

/* The dialog has no trigger of its own, so the focus goes back by hand. */
function onSaveGroupClosed(event: Event) {
  event.preventDefault();
  saveGroupOpener?.focus();
}

async function saveGroup(payload: {
  name: string;
  rules: KeywordGroupRuleInput[];
}) {
  if (saveGroupPending.value) return;
  saveGroupPending.value = true;
  saveGroupError.value = null;
  try {
    const response = await $fetch<KeywordGroupMutationResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/groups?${filterQueryString.value}`,
      { method: "POST", body: payload },
    );
    saveGroupOpen.value = false;
    await navigateTo(
      localePath(
        `${projectKeywordGroupPath(projectId, response.group)}?${filterQueryString.value}`,
      ),
    );
  } catch (error) {
    saveGroupError.value = groupSaveErrorMessage(error);
  } finally {
    saveGroupPending.value = false;
  }
}

const toMatcherRuleNode = (
  node: KeywordGroupRuleNodeDto,
): KeywordGroupRuleTreeNode | null => {
  if (node.kind === "group") {
    const rules = node.rules
      .map((child) => toMatcherRuleNode(child))
      .filter((child): child is KeywordGroupRuleTreeNode => child !== null);

    if (rules.length === 0) return null;

    return {
      kind: "group",
      operator: node.operator,
      not: node.not ?? false,
      rules,
    };
  }

  const normalizedTerm = normalizeProjectKeywordQuery(node.term);
  if (!normalizedTerm || !isKeywordGroupRuleMode(node.mode)) return null;

  return {
    kind: "rule",
    mode: node.mode,
    term: node.term,
    normalizedTerm,
    not: node.not ?? false,
  };
};

const toGroupMatcherRules = (
  group: KeywordGroupListResponse["groups"][number],
) => {
  if (group.ruleTree.length > 0) {
    const nodes = group.ruleTree
      .map((node) => toMatcherRuleNode(node))
      .filter((node): node is KeywordGroupRuleTreeNode => node !== null);
    if (nodes.length > 0) return nodes;
  }

  return group.rules
    .map((rule): KeywordGroupRuleTreeNode | null => {
      const normalizedTerm = normalizeProjectKeywordQuery(rule.term);
      if (!normalizedTerm) return null;

      return {
        kind: "rule",
        mode: rule.mode,
        term: rule.term,
        normalizedTerm,
        not: rule.not ?? false,
      };
    })
    .filter((rule): rule is KeywordGroupRuleTreeNode => rule !== null);
};

// Inline "group by" — collapses the flat query list into the project's keyword
// groups. Group metrics come from the server (exact); the "Ungruppiert" bucket
// is computed client-side with the shared matcher over the loaded queries.
const groupByEnabled = ref(false);

const groupsKey = computed(
  () => `project-queries-groups:${projectId}:${filterQueryString.value}`,
);
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;
const {
  data: groupsData,
  status: groupsStatus,
  execute: loadGroups,
} = useAsyncData(
  groupsKey,
  () =>
    $fetch<KeywordGroupListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/groups?${filterQueryString.value}`,
      fetchOptions,
    ),
  {
    default: () => ({ groups: [] }),
    immediate: false,
    watch: [filterQueryString],
  },
);

const toggleGroupBy = async () => {
  groupByEnabled.value = !groupByEnabled.value;
  if (groupByEnabled.value) await loadGroups();
};

/* Without the groups every query would count as ungrouped, so the grouped
   table waits for both requests. It starts "idle". */
const groupedState = computed(() =>
  combineStates(
    queriesState.value,
    sectionState(groupsStatus.value, groupsData.value),
  ),
);

const allMatcherRules = computed(() =>
  groupsData.value.groups.flatMap((group) => toGroupMatcherRules(group)),
);

const groupPath = (group: { id: string }) =>
  localePath(
    `${projectKeywordGroupPath(projectId, group)}?${filterQueryString.value}`,
  );

const groupedRows = computed(() => {
  if (groupedState.value !== "ready") return [];

  const rows = groupsData.value.groups.map((group) => ({
    name: group.name,
    keywords: group.capped
      ? `≥ ${formatInt(group.matchedQueryCount)}`
      : formatInt(group.matchedQueryCount),
    clicks: formatInt(group.clicks),
    impressions: formatInt(group.impressions),
    ctr: formatPct(group.ctr),
    position: formatOptionalPosition(group.position),
    trend: group.change,
    to: groupPath(group),
    sortClicks: group.clicks,
    keywordsSort: group.matchedQueryCount,
    clicksSort: group.clicks,
    impressionsSort: group.impressions,
    ctrSort: group.ctr,
    positionSort: positionSortValue(group.position),
  }));

  const rules = allMatcherRules.value;
  const ungrouped =
    rules.length === 0
      ? queries.value
      : queries.value.filter(
          (query) =>
            !candidateMatchesRuleNodes(
              {
                query: query.query,
                normalizedQuery: normalizeProjectKeywordQuery(query.query),
              },
              rules,
            ),
        );

  if (ungrouped.length > 0) {
    let clicks = 0;
    let impressions = 0;
    let weightedPosition = 0;
    let weight = 0;
    for (const query of ungrouped) {
      clicks += query.clicks;
      impressions += query.impressions;
      if (typeof query.position === "number") {
        const rowWeight = query.impressions > 0 ? query.impressions : 1;
        weightedPosition += query.position * rowWeight;
        weight += rowWeight;
      }
    }
    rows.push({
      name: "Ungruppiert",
      keywords: formatInt(ungrouped.length),
      clicks: formatInt(clicks),
      impressions: formatInt(impressions),
      ctr: formatPct(impressions > 0 ? (clicks / impressions) * 100 : 0),
      position:
        weight > 0
          ? formatOptionalPosition(
              Math.round((weightedPosition / weight) * 100) / 100,
            )
          : "—",
      trend: null,
      to: "",
      sortClicks: clicks,
      keywordsSort: ungrouped.length,
      clicksSort: clicks,
      impressionsSort: impressions,
      ctrSort: impressions > 0 ? (clicks / impressions) * 100 : 0,
      positionSort: positionSortValue(
        weight > 0 ? weightedPosition / weight : null,
      ),
    });
  }

  const max = largest(rows.map((row) => row.sortClicks));
  return rows
    .map((row) => ({ ...row, clicksShare: barPercent(row.sortClicks, max) }))
    .sort((a, b) => b.sortClicks - a.sortClicks);
});

const groupedColumns = [
  { key: "name", label: "Gruppe", clip: true },
  { key: "keywords", label: "Keywords", align: "right" as const },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Ø Position", align: "right" as const },
  { key: "trend", label: "Veränderung (7 T)", align: "right" as const },
];

const groupRowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" && row.to.length > 0 ? row.to : undefined;
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader title="Suchanfragen" :description="description">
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
        <RhButton
          variant="secondary"
          :disabled="exportState !== 'ready'"
          @click="exportCsv"
        >
          Export
        </RhButton>
        <RhButton
          :disabled="saveGroupDraft.prefill === null"
          :aria-describedby="
            saveGroupDraft.reason ? 'save-group-reason' : undefined
          "
          @click="openSaveGroup"
        >
          Als Gruppe speichern
        </RhButton>
        <p
          v-if="saveGroupDraft.reason"
          id="save-group-reason"
          class="w-full text-right text-[13px] text-fg-2"
        >
          {{ saveGroupDraft.reason }}
        </p>
      </template>
    </RhPageHeader>

    <RhFilterBar class="mt-[26px]">
      <!-- The search filters queries; the grouped table lists groups. -->
      <RhSearchField
        v-model="search"
        label="Suchanfrage filtern"
        :disabled="groupByEnabled"
      />
      <RhButton
        v-if="activeView"
        variant="secondary"
        :aria-label="`Filter entfernen: ${activeView.label}`"
        @click="clearView"
      >
        {{ activeView.label }} ✕
      </RhButton>
      <AppPrototypeSelectFilter
        label="Land"
        :model-value="performanceFilters.country"
        :options="PROJECT_PERFORMANCE_COUNTRY_OPTIONS"
        @update:model-value="updatePerformanceFilter('country', $event)"
      />
      <template #actions>
        <RhButton
          :variant="groupByEnabled ? 'primary' : 'secondary'"
          :aria-pressed="groupByEnabled"
          @click="toggleGroupBy"
        >
          Gruppieren
        </RhButton>
      </template>
    </RhFilterBar>

    <Dialog v-model:open="saveGroupOpen">
      <DialogContent
        class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl grid-cols-[minmax(0,1fr)] overflow-y-auto border-overlay-line bg-overlay pt-11"
        @close-auto-focus="onSaveGroupClosed"
      >
        <DialogTitle class="sr-only">Als Gruppe speichern</DialogTitle>
        <AppKeywordGroupForm
          :queries="queries"
          :prefill="saveGroupPrefill"
          :preview-state="queriesState"
          :preview-note="savePreviewNote"
          :submitting="saveGroupPending"
          :error-message="saveGroupError"
          @submit="saveGroup"
          @cancel="saveGroupOpen = false"
        />
        <DialogDescription class="text-[13px] text-fg-2">
          Land und Zeitraum werden nicht in der Gruppe gespeichert.
        </DialogDescription>
      </DialogContent>
    </Dialog>

    <RhListTable
      v-if="groupByEnabled"
      key="grouped"
      ref="listTable"
      class="mt-3.5"
      :columns="groupedColumns"
      :rows="groupedRows"
      :state="groupedState"
      :reset-key="filterQueryString"
      :row-to="groupRowDestination"
      :sort-value-for="sortValueFor"
      :initial-sort="{ columnKey: 'clicks', direction: 'desc' }"
      empty-text="Keine Gruppen."
    >
      <template #cell-clicks="{ row }">
        <RhBarCell
          :value="String(row.clicks)"
          :percent="Number(row.clicksShare)"
        />
      </template>
      <template #cell-trend="{ row }">
        <AppRankDeltaCell :change="row.trend as number" />
      </template>
      <template v-if="capped && groupedState === 'ready'" #note>
        <p class="border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2">
          „Ungruppiert“ rechnet nur mit den Top {{ QUERY_LIST_CAP }}
          Suchanfragen nach Klicks.
        </p>
      </template>
    </RhListTable>
    <RhListTable
      v-else
      key="queries"
      ref="listTable"
      class="mt-3.5 [--rh-clip-max:16rem]"
      :columns="queryColumns"
      :rows="queryRows"
      :state="queriesState"
      :reset-key="resetKey"
      :sum-text="querySum"
      :total-text="totalText"
      :row-to="rowDestination"
      :sort-value-for="sortValueFor"
      :initial-sort="{ columnKey: 'clicks', direction: 'desc' }"
      :empty-text="emptyText"
    >
      <template #cell-query="{ row }">
        <span class="flex items-center gap-2">
          <span class="rh-clip rh-clip-min" :title="String(row.query)">
            {{ row.query }}
          </span>
          <AppNewBadge v-if="row.isNew" />
        </span>
      </template>
      <template #cell-clicks="{ row }">
        <RhBarCell
          :value="String(row.clicks)"
          :percent="Number(row.clicksShare)"
        />
      </template>
      <!-- Narrow, so the target page is readable without scrolling the table
           sideways on a laptop. -->
      <template #cell-targetPage="{ row }">
        <span
          class="rh-clip [--rh-clip-max:11rem]"
          :title="String(row.targetPageUrl)"
        >
          {{ row.targetPage }}
        </span>
      </template>
      <template #cell-trend="{ row }">
        <AppRankDeltaCell :change="row.trend as NullableNumber" />
      </template>
    </RhListTable>
  </div>
</template>
