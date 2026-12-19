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
import { queryView } from "~/utils/search-console-section";
import { formatAxisDay } from "~/utils/rh-chart";
import { localeDate } from "~/utils/locale-tag";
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
  PROJECT_PERFORMANCE_PERIOD_OPTIONS,
  projectPerformanceFiltersToQuery,
  translatedCountryOptions,
} from "~/utils/project-performance-filters";
import { targetStatusLabel } from "~/utils/project-keyword-target-pages";
import {
  groupSaveErrorMessage,
  saveAsGroupDraft,
  type KeywordGroupPrefill,
} from "~/utils/save-as-group";
import { downloadFile } from "~/utils/download-file";
import {
  bingReadOutcome,
  bingWeeksRange,
  bingWeeksState,
} from "~/utils/bing-section";
import { mergeQueryRows } from "~/utils/search-performance-merge";
import {
  bingNoticeKey,
  listMode,
  sideCells,
  sideColumns,
} from "~/utils/search-performance-view";
import { bingQueriesTable } from "~~/shared/exports/bing";
import type { BingQueriesResponse } from "~~/shared/types/bing";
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

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.searchConsole.queries",
});

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const listLabels = useRhListLabels();
const countryOptions = computed(() => translatedCountryOptions(t));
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

/* ── Bing: asked only when the source includes it ──────────────────────── */

const {
  source,
  available: bingAvailable,
  includeGoogle,
  includeBing,
  needsReconnect,
  status: bingConnection,
} = useSearchPerformanceSource(projectId);

const bingQueryString = computed(
  () => `${new URLSearchParams(normalizedFilterQuery.value)}&limit=500`,
);
const {
  data: bingData,
  status: bingRequest,
  error: bingError,
} = useBingSection<BingQueriesResponse>(
  projectId,
  "queries",
  bingQueryString,
  includeBing,
);
const bingOutcome = computed(() =>
  bingData.value ? bingReadOutcome(bingData.value) : null,
);
const bingLoading = computed(
  () =>
    includeBing.value &&
    !bingError.value &&
    (bingRequest.value === "pending" || !bingData.value),
);
/* While Bing loads, the chosen source keeps its columns (with dashes). */
const mode = computed(() =>
  listMode({
    includeGoogle: includeGoogle.value,
    includeBing: includeBing.value,
    bingUsable: bingOutcome.value
      ? bingOutcome.value.usable
      : bingLoading.value,
    bingOutcome: bingOutcome.value,
  }),
);
const bingNotice = computed(() =>
  bingNoticeKey({
    includeBing: includeBing.value,
    requestFailed: !!bingError.value,
    outcome: bingOutcome.value,
  }),
);
const bingRows = computed(() =>
  bingData.value?.connected ? bingData.value.queries : [],
);
/* The request asks for the top of the list: more rows exist than came back. */
const bingCapped = computed(
  () =>
    bingData.value?.connected === true &&
    bingData.value.total > bingRows.value.length,
);
const bingWeeksText = computed(() => {
  if (mode.value === "google" || !bingData.value?.connected) return null;
  const range = bingWeeksRange(bingData.value.weeks, locale.value);
  return range
    ? t("searchPerformance.bingWeeks", range)
    : t("searchPerformance.bingMissing");
});
/* The period holds no whole Bing week: its lists stay empty. */
const bingWeeksNone = computed(
  () =>
    bingData.value?.connected === true &&
    bingWeeksState(bingData.value.weeks) === "none",
);
/* The table waits for Bing too while it shows Bing columns. */
const tableState = computed(() =>
  mode.value === "google"
    ? queriesState.value
    : mode.value === "bing"
      ? bingLoading.value
        ? "loading"
        : "ready"
      : combineStates(
          queriesState.value,
          bingLoading.value ? "loading" : "ready",
        ),
);
/* A list at the endpoint's cap is a part of the whole, never the whole. */
const capped = computed(() => queries.value.length >= QUERY_LIST_CAP);

const search = ref("");

/* Set by the links of the overview; the URL stays the source of truth. */
const activeView = computed(() =>
  queryView(
    Array.isArray(route.query.view) ? route.query.view[0] : route.query.view,
    t,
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

/* One row per query, Google beside Bing. A Bing-only row has no detail page
   and no Google figures; a view such as "losses" is a Google view. */
const mergedRows = computed(() => {
  const term = search.value.toLowerCase();
  return mergeQueryRows(filtered.value, bingRows.value).filter(
    (row) =>
      row.google !== null ||
      (!activeView.value && (!term || row.label.toLowerCase().includes(term))),
  );
});
const bingListRows = computed(() => {
  const term = search.value.toLowerCase();
  return bingRows.value.filter(
    (row) => !term || row.query.toLowerCase().includes(term),
  );
});

const description = computed(() => {
  if (mode.value === "bing") {
    const count = readyCount(
      tableState.value,
      bingRows.value.length,
      locale.value,
    );
    const range = t("searchConsole.range", {
      from: formatAxisDay(performanceFilters.value.startDate, locale.value),
      to: formatAxisDay(performanceFilters.value.endDate, locale.value),
    });
    const subject = bingCapped.value
      ? t("searchConsole.queries.topCount", { count })
      : t("searchConsole.queries.count", { count }, bingRows.value.length);
    return `${subject} ${range}.`;
  }
  const count = readyCount(
    queriesState.value,
    queries.value.length,
    locale.value,
  );
  const subject =
    queriesState.value === "ready" && capped.value
      ? t("searchConsole.queries.topCount", { count: QUERY_LIST_CAP })
      : t("searchConsole.queries.count", { count }, queries.value.length);
  const range = t("searchConsole.range", {
    from: formatAxisDay(performanceFilters.value.startDate, locale.value),
    to: formatAxisDay(performanceFilters.value.endDate, locale.value),
  });
  return `${subject} ${range}.`;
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

/* The weekly history of a query Google has no detail page for. */
const bingQueryPath = (query: string) =>
  localePath(
    `/project/${encodeURIComponent(projectId)}/search-console/bing-detail?${filterQueryString.value}&${new URLSearchParams({ query })}`,
  );

const maxClicks = computed(() => largest(queries.value.map((q) => q.clicks)));

const googleRows = computed(() =>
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
    clicks: formatInt(q.clicks, locale.value),
    impressions: formatInt(q.impressions, locale.value),
    ctr: formatPct(q.ctr, locale.value),
    position: formatOptionalPosition(q.position, locale.value),
    trend: knownChange(q.change),
    /* As a path: the domain is the same in every row and would fill the
       column. The tooltip has the whole address.
       Not every query has a target page; both target cells then stay empty. */
    targetPage: q.targetPage?.url
      ? displayProjectRelativeUrl(q.targetPage.url, projectDomain.value)
      : "",
    targetPageUrl: q.targetPage?.url ?? "",
    targetStatus: targetStatusLabel(q.targetStatus, t),
    firstSeen: formatOptionalDate(q.firstSeenDate),
    lastSeen: formatOptionalDate(q.lastSeenDate),
    to: keywordPath(q),
  })),
);

/* Both sources side by side. The Google side keeps the detail columns; a
   Bing-only row shows dashes there and has no detail page. */
const allRows = computed(() =>
  mergedRows.value.map((row, index) => {
    const q = row.google;
    const side = (item: NonNullable<typeof q> | (typeof row)["bing"]) =>
      item
        ? {
            clicks: item.clicks,
            impressions: item.impressions,
            ctr: item.ctr,
            position: item.position,
          }
        : null;
    return {
      index,
      query: row.label,
      isNew: q?.isNew || row.bing?.isNew ? 1 : 0,
      ...sideCells("g", side(q), locale.value),
      ...sideCells("b", side(row.bing), locale.value),
      trend: knownChange(q?.change),
      targetPage: q?.targetPage?.url
        ? displayProjectRelativeUrl(q.targetPage.url, projectDomain.value)
        : "",
      targetPageUrl: q?.targetPage?.url ?? "",
      targetStatus: q ? targetStatusLabel(q.targetStatus, t) : "",
      firstSeen: formatOptionalDate(q?.firstSeenDate ?? null),
      lastSeen: formatOptionalDate(q?.lastSeenDate ?? null),
      firstSeenSort: q?.firstSeenDate ?? "",
      lastSeenSort: q?.lastSeenDate ?? "",
      to: q ? keywordPath(q) : bingQueryPath(row.label),
    };
  }),
);

/* Bing alone: its weekly table, with the click position and no target page. */
const maxBingClicks = computed(() =>
  largest(bingRows.value.map((q) => q.clicks)),
);
const bingTableRows = computed(() =>
  bingListRows.value.map((q, index) => ({
    index,
    query: q.query,
    isNew: q.isNew ? 1 : 0,
    clicksSort: q.clicks,
    clicksShare: barPercent(q.clicks, maxBingClicks.value),
    impressionsSort: q.impressions,
    ctrSort: q.ctr,
    positionSort: q.position,
    clickPositionSort: q.clickPosition,
    clicks: formatInt(q.clicks, locale.value),
    impressions: formatInt(q.impressions, locale.value),
    ctr: formatPct(q.ctr, locale.value),
    position: formatOptionalPosition(q.position, locale.value),
    clickPosition: formatOptionalPosition(q.clickPosition, locale.value),
    trend: knownChange(q.change),
    firstSeenSort: q.firstSeenDate ?? "",
    lastSeenSort: q.lastSeenDate ?? "",
    firstSeen: formatOptionalDate(q.firstSeenDate),
    lastSeen: formatOptionalDate(q.lastSeenDate),
    to: bingQueryPath(q.query),
  })),
);

const queryRows = computed(() =>
  mode.value === "all"
    ? allRows.value
    : mode.value === "bing"
      ? bingTableRows.value
      : googleRows.value,
);

/* The figures, in the same order in both tables. */
const figureColumns = computed(() => [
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

const dateColumns = computed(() => [
  {
    key: "firstSeen",
    label: t("exports.columns.firstSeen"),
    align: "right" as const,
  },
  {
    key: "lastSeen",
    label: t("exports.columns.lastSeen"),
    align: "right" as const,
  },
]);

const shortLabels = computed(() => ({
  clicks: t("bing.queries.short.clicks"),
  impressions: t("bing.queries.short.impressions"),
  ctr: t("bing.queries.short.ctr"),
  position: t("bing.queries.short.position"),
}));

const queryColumns = computed(() => {
  const query = {
    key: "query",
    label: t("searchConsole.query"),
    clip: true,
  };
  if (mode.value === "bing") {
    return [
      query,
      ...figureColumns.value.filter((column) => column.key !== "trend"),
      {
        key: "clickPosition",
        label: t("bing.queries.clickPosition"),
        align: "right" as const,
      },
      {
        key: "trend",
        label: t("bing.queries.change"),
        align: "right" as const,
      },
      ...dateColumns.value,
    ];
  }
  const detail = [
    { key: "targetPage", label: t("exports.columns.targetPage"), clip: true },
    { key: "targetStatus", label: t("exports.columns.targetStatus") },
    ...dateColumns.value,
  ];
  if (mode.value === "all") {
    return [
      query,
      ...sideColumns(
        "g",
        t("searchPerformance.source.google"),
        shortLabels.value,
      ),
      ...sideColumns(
        "b",
        t("searchPerformance.source.bing"),
        shortLabels.value,
      ),
      {
        key: "trend",
        label: t("exports.columns.change7d"),
        align: "right" as const,
      },
      ...detail,
    ];
  }
  return [query, ...figureColumns.value, ...detail];
});

const initialSort = computed(() => ({
  columnKey: mode.value === "all" ? "gClicks" : "clicks",
  direction: "desc" as const,
}));

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

/* The cells hold formatted text; the *Sort fields carry the values. */
const sortValueFor = (row: Record<string, TableCellValue>, columnKey: string) =>
  row[`${columnKey}Sort`];

const emptyText = computed(() =>
  mode.value === "bing"
    ? emptyRowsText({
        loaded: bingRows.value.length,
        noData: bingWeeksNone.value
          ? t("searchPerformance.bingMissing")
          : t("bing.queries.empty"),
        noMatch: t("list.noMatch"),
      })
    : emptyRowsText({
        loaded: queries.value.length,
        noData: t("searchConsole.queries.empty"),
        noMatch: t("list.noMatch"),
      }),
);

const sumText = (clicks: number) =>
  t("searchConsole.sumClicks", { count: formatInt(clicks, locale.value) });

/* A sum over both sources would count two units of time as one, so the
   combined table has none. */
const querySum = computed(() =>
  mode.value === "all"
    ? null
    : sumText(
        sumOf(
          (mode.value === "bing" ? bingListRows.value : filtered.value).map(
            (q) => q.clicks,
          ),
        ),
      ),
);

const bingTopText = computed(() =>
  bingCapped.value
    ? t("searchPerformance.bingTop", {
        cap: formatInt(bingRows.value.length, locale.value),
      })
    : null,
);

const totalText = computed(() => {
  if (mode.value === "bing") return bingTopText.value;
  if (!capped.value) return mode.value === "all" ? bingTopText.value : null;
  return filtered.value.length === queries.value.length
    ? t("searchConsole.queries.topByClicks", { cap: QUERY_LIST_CAP })
    : t("searchConsole.queries.fromTop", {
        count: formatInt(filtered.value.length, locale.value),
        cap: QUERY_LIST_CAP,
      });
});

const resetKey = computed(
  () =>
    `${filterQueryString.value}|${search.value}|${activeView.value?.key ?? ""}|${mode.value}`,
);

const dateLabel = localeDate({
  day: "numeric",
  month: "short",
  year: "numeric",
});

function formatOptionalDate(value: string | null) {
  const missing = t("searchConsole.queries.notAvailable");
  if (!value) return missing;

  const date = new Date(`${value}T00:00:00.000Z`);

  return Number.isNaN(date.getTime()) ? missing : dateLabel(date, locale.value);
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
  if (grouped.value) {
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
  if (mode.value === "bing") {
    download(
      bingQueriesTable,
      rows.map((row) => {
        const q = bingListRows.value[Number(row.index)]!;
        return {
          query: q.query,
          clicks: q.clicks,
          impressions: q.impressions,
          ctr: q.ctr,
          position: q.position,
          clickPosition: q.clickPosition,
          change: knownChange(q.change),
          firstSeenDate: q.firstSeenDate,
          lastSeenDate: q.lastSeenDate,
        };
      }),
    );
    return;
  }
  /* Next to Bing the export is the Google table of the rows Google has. */
  const googleOf = (row: Record<string, TableCellValue>) =>
    mode.value === "all"
      ? mergedRows.value[Number(row.index)]!.google
      : filtered.value[Number(row.index)]!;
  download(
    gscQueriesTable,
    rows.flatMap((row) => {
      const q = googleOf(row);
      if (!q) return [];
      return [
        {
          query: q.query,
          clicks: q.clicks,
          impressions: q.impressions,
          ctr: q.ctr,
          position: q.position,
          change: knownChange(q.change),
          targetPageUrl: q.targetPage?.url ?? null,
          targetStatus: targetStatusLabel(q.targetStatus, t),
          firstSeenDate: q.firstSeenDate,
          lastSeenDate: q.lastSeenDate,
        },
      ];
    }),
  );
}

const exportState = computed(() =>
  grouped.value ? groupedState.value : tableState.value,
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
    ? t("searchConsole.queries.previewCapped", { cap: QUERY_LIST_CAP })
    : t("searchConsole.queries.previewList"),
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
    saveGroupError.value = t(groupSaveErrorMessage(error));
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
/* Groups are Google's: next to Bing alone they have nothing to count. */
const grouped = computed(() => groupByEnabled.value && mode.value !== "bing");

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
      ? `≥ ${formatInt(group.matchedQueryCount, locale.value)}`
      : formatInt(group.matchedQueryCount, locale.value),
    clicks: formatInt(group.clicks, locale.value),
    impressions: formatInt(group.impressions, locale.value),
    ctr: formatPct(group.ctr, locale.value),
    position: formatOptionalPosition(group.position, locale.value),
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
      name: t("searchConsole.queries.ungrouped"),
      keywords: formatInt(ungrouped.length, locale.value),
      clicks: formatInt(clicks, locale.value),
      impressions: formatInt(impressions, locale.value),
      ctr: formatPct(
        impressions > 0 ? (clicks / impressions) * 100 : 0,
        locale.value,
      ),
      position:
        weight > 0
          ? formatOptionalPosition(
              Math.round((weightedPosition / weight) * 100) / 100,
              locale.value,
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

const groupedColumns = computed(() => [
  { key: "name", label: t("exports.columns.group"), clip: true },
  {
    key: "keywords",
    label: t("exports.columns.keywords"),
    align: "right" as const,
  },
  ...figureColumns.value,
]);

const groupRowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" && row.to.length > 0 ? row.to : undefined;
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader
      :title="$t('nav.searchConsole.queries')"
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
        <RhButton
          variant="secondary"
          :disabled="exportState !== 'ready'"
          @click="exportCsv"
        >
          {{ $t("searchConsole.export") }}
        </RhButton>
        <RhButton
          :disabled="saveGroupDraft.prefill === null"
          :aria-describedby="
            saveGroupDraft.reason ? 'save-group-reason' : undefined
          "
          @click="openSaveGroup"
        >
          {{ $t("searchConsole.queries.saveAsGroup") }}
        </RhButton>
        <p
          v-if="saveGroupDraft.reason"
          id="save-group-reason"
          class="w-full text-right text-[13px] text-fg-2"
        >
          {{ $t(saveGroupDraft.reason) }}
        </p>
      </template>
    </RhPageHeader>

    <AppBingReauthNotice
      v-if="needsReconnect"
      class="mt-[26px]"
      :project-id="projectId"
      :since="bingConnection?.reauthRequiredAt ?? null"
    />

    <RhFilterBar class="mt-[26px]">
      <AppSourceSwitch v-model="source" :available="bingAvailable" />
      <!-- The search filters queries; the grouped table lists groups. -->
      <RhSearchField
        v-model="search"
        :label="$t('searchConsole.queries.filter')"
        :disabled="grouped"
      />
      <RhButton
        v-if="activeView"
        variant="secondary"
        :aria-label="
          $t('listPages.pages.removeFilter', { filter: activeView.label })
        "
        @click="clearView"
      >
        {{ activeView.label }} ✕
      </RhButton>
      <AppPrototypeSelectFilter
        :label="$t('detail.common.country')"
        :model-value="performanceFilters.country"
        :options="countryOptions"
        @update:model-value="updatePerformanceFilter('country', $event)"
      />
      <span v-if="bingNotice" class="text-[13.5px] text-fg-2">
        {{ $t(bingNotice) }}
      </span>
      <template #actions>
        <RhChip v-if="bingWeeksText">{{ bingWeeksText }}</RhChip>
        <RhButton
          v-if="mode !== 'bing'"
          :variant="groupByEnabled ? 'primary' : 'secondary'"
          :aria-pressed="groupByEnabled"
          @click="toggleGroupBy"
        >
          {{ $t("searchConsole.queries.groupBy") }}
        </RhButton>
      </template>
    </RhFilterBar>

    <Dialog v-model:open="saveGroupOpen">
      <DialogContent
        class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl grid-cols-[minmax(0,1fr)] overflow-y-auto border-overlay-line bg-overlay pt-11"
        @close-auto-focus="onSaveGroupClosed"
      >
        <DialogTitle class="sr-only">
          {{ $t("searchConsole.queries.saveAsGroup") }}
        </DialogTitle>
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
          {{ $t("searchConsole.queries.notSaved") }}
        </DialogDescription>
      </DialogContent>
    </Dialog>

    <RhListTable
      v-if="grouped"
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
      :empty-text="$t('searchConsole.queries.noGroups')"
      :labels="listLabels"
    >
      <template #cell-clicks="{ row }">
        <RhBarCell
          :value="String(row.clicks)"
          :percent="Number(row.clicksShare)"
        />
      </template>
      <template #cell-trend="{ row }">
        <AppRankDeltaCell :change="row.trend as number" :locale="locale" />
      </template>
      <template v-if="capped && groupedState === 'ready'" #note>
        <p class="border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2">
          {{
            $t("searchConsole.queries.ungroupedNote", { cap: QUERY_LIST_CAP })
          }}
        </p>
      </template>
    </RhListTable>
    <RhListTable
      v-else
      :key="`queries-${mode}`"
      ref="listTable"
      class="mt-3.5 [--rh-clip-max:16rem]"
      :columns="queryColumns"
      :rows="queryRows"
      :state="tableState"
      :nulls-last="mode !== 'google'"
      :reset-key="resetKey"
      :sum-text="querySum"
      :total-text="totalText"
      :row-to="rowDestination"
      :sort-value-for="sortValueFor"
      :initial-sort="initialSort"
      :empty-text="emptyText"
      :labels="listLabels"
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
        <AppRankDeltaCell
          :change="row.trend as NullableNumber"
          :locale="locale"
        />
      </template>
    </RhListTable>
  </div>
</template>
