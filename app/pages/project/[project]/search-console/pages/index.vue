<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { projectPagePath } from "~/utils/project-page-paths";
import {
  displayUrl,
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
  sumOf,
} from "~/utils/rh-list";
import { fullStop } from "~/utils/search-console-section";
import { formatAxisDay } from "~/utils/rh-chart";
import { combineStates, sectionState } from "~/utils/section-state";
import {
  bingReadOutcome,
  bingWeeksRange,
  bingWeeksState,
} from "~/utils/bing-section";
import { mergePageRows } from "~/utils/search-performance-merge";
import {
  bingNoticeKey,
  listMode,
  sideCells,
  sideColumns,
} from "~/utils/search-performance-view";
import { bingPagesTable } from "~~/shared/exports/bing";
import type { BingPagesResponse } from "~~/shared/types/bing";
import {
  normalizeHttpStatusFilter,
  pageMatchesHttpStatus,
} from "~/utils/project-page-status";
import type { HttpStatusFilter } from "~/utils/project-page-status";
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
import { downloadFile } from "~/utils/download-file";
import { gscPagesTable } from "~~/shared/exports/search-console";
import { exportFileName, serializeCsv } from "~~/shared/utils/table-export";

// Vue's ESLint template parser reads a bare `|` in a template as a filter.
type NullableNumber = number | null;

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.searchConsole.pages",
});

const route = useRoute();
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
const activeHttpStatusFilter = computed(() =>
  normalizeHttpStatusFilter(route.query.httpStatus),
);
const projectDataFilters = computed(() => ({
  ...normalizedFilterQuery.value,
  ...(activeHttpStatusFilter.value
    ? { httpStatus: activeHttpStatusFilter.value }
    : {}),
}));
const { pages, pagesSummary, pagesStatus, projects } = await useProjectData(
  projectId,
  projectDataFilters,
);
const pagesState = computed(() => sectionState(pagesStatus.value, pages.value));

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
} = useBingSection<BingPagesResponse>(
  projectId,
  "pages",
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
const bingPages = computed(() =>
  bingData.value?.connected ? bingData.value.pages : [],
);
/* The request asks for the top of the list: more rows exist than came back. */
const bingCapped = computed(
  () =>
    bingData.value?.connected === true &&
    bingData.value.total > bingPages.value.length,
);
const bingTopText = computed(() =>
  bingCapped.value
    ? t("searchPerformance.bingTop", {
        cap: formatInt(bingPages.value.length, locale.value),
      })
    : null,
);
const bingWeeksNone = computed(
  () =>
    bingData.value?.connected === true &&
    bingWeeksState(bingData.value.weeks) === "none",
);
const bingWeeksText = computed(() => {
  if (mode.value === "google" || !bingData.value?.connected) return null;
  const range = bingWeeksRange(bingData.value.weeks, locale.value);
  return range
    ? t("searchPerformance.bingWeeks", range)
    : t("searchPerformance.bingMissing");
});
const tableState = computed(() =>
  mode.value === "google"
    ? pagesState.value
    : mode.value === "bing"
      ? bingLoading.value
        ? "loading"
        : "ready"
      : combineStates(
          pagesState.value,
          bingLoading.value ? "loading" : "ready",
        ),
);

const search = ref("");
const filtered = computed(() => {
  const normalizedSearch = search.value.trim().toLowerCase();

  return pages.value.filter((p) => {
    const matchesSearch =
      normalizedSearch.length === 0 ||
      `${p.title ?? ""} ${p.url}`.toLowerCase().includes(normalizedSearch);

    return (
      matchesSearch && pageMatchesHttpStatus(p, activeHttpStatusFilter.value)
    );
  });
});

/* One row per page, Google beside Bing. A Bing URL that belongs to no page of
   the project stays its own row without a detail link. The HTTP filter is a
   Google filter, so it leaves no Bing-only rows. */
const mergedRows = computed(() => {
  const term = search.value.trim().toLowerCase();
  return mergePageRows(filtered.value, bingPages.value).filter(
    (row) =>
      row.google !== null ||
      (!activeHttpStatusFilter.value &&
        (!term ||
          `${row.bing?.title ?? ""} ${row.bing?.url ?? ""}`
            .toLowerCase()
            .includes(term))),
  );
});
const bingListRows = computed(() => {
  const term = search.value.trim().toLowerCase();
  return bingPages.value.filter(
    (p) => !term || `${p.title ?? ""} ${p.url}`.toLowerCase().includes(term),
  );
});

const maxClicks = computed(() => largest(pages.value.map((p) => p.clicks)));

const googleRows = computed(() =>
  filtered.value.map((p, index) => ({
    /* Which entry of `filtered` this is, for the export. */
    index,
    page: pageTitle(p.url, p.title),
    isNew: p.isNew ? 1 : 0,
    clicksSort: p.clicks,
    clicksShare: barPercent(p.clicks, maxClicks.value),
    impressionsSort: p.impressions,
    ctrSort: p.ctr,
    positionSort: positionSortValue(p.position),
    clicks: formatInt(p.clicks, locale.value),
    impressions: formatInt(p.impressions, locale.value),
    ctr: formatPct(p.ctr, locale.value),
    position: formatOptionalPosition(p.position, locale.value),
    trend: knownChange(p.change),
    to: pagePath(p),
  })),
);

const sideOf = (
  item: {
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
  } | null,
) =>
  item
    ? {
        clicks: item.clicks,
        impressions: item.impressions,
        ctr: item.ctr,
        position: item.position,
      }
    : null;

const allRows = computed(() =>
  mergedRows.value.map((row, index) => ({
    index,
    page: row.google
      ? pageTitle(row.google.url, row.google.title)
      : pageTitle(row.bing!.url, row.bing!.title ?? undefined),
    isNew: row.google?.isNew || row.bing?.isNew ? 1 : 0,
    ...sideCells("g", sideOf(row.google), locale.value),
    ...sideCells("b", sideOf(row.bing), locale.value),
    trend: knownChange(row.google?.change),
    to: row.pageId
      ? pagePath({ id: row.pageId, url: row.google?.url ?? row.bing!.url })
      : bingPagePath(row.bing!.url),
  })),
);

const maxBingClicks = computed(() =>
  largest(bingPages.value.map((p) => p.clicks)),
);
const bingTableRows = computed(() =>
  bingListRows.value.map((p, index) => ({
    index,
    page: pageTitle(p.url, p.title ?? undefined),
    isNew: p.isNew ? 1 : 0,
    clicksSort: p.clicks,
    clicksShare: barPercent(p.clicks, maxBingClicks.value),
    impressionsSort: p.impressions,
    ctrSort: p.ctr,
    positionSort: p.position,
    clickPositionSort: p.clickPosition,
    clicks: formatInt(p.clicks, locale.value),
    impressions: formatInt(p.impressions, locale.value),
    ctr: formatPct(p.ctr, locale.value),
    position: formatOptionalPosition(p.position, locale.value),
    clickPosition: formatOptionalPosition(p.clickPosition, locale.value),
    trend: knownChange(p.change),
    to: p.pageId ? pagePath({ id: p.pageId, url: p.url }) : bingPagePath(p.url),
  })),
);

const pageRows = computed(() =>
  mode.value === "all"
    ? allRows.value
    : mode.value === "bing"
      ? bingTableRows.value
      : googleRows.value,
);

const shortLabels = computed(() => ({
  clicks: t("bing.pages.short.clicks"),
  impressions: t("bing.pages.short.impressions"),
  ctr: t("bing.pages.short.ctr"),
  position: t("bing.pages.short.position"),
}));

const pageColumns = computed(() => {
  const page = { key: "page", label: t("exports.columns.page"), clip: true };
  const trend = (label: string) => ({
    key: "trend",
    label,
    align: "right" as const,
  });
  const figures = [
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
  ];
  if (mode.value === "bing") {
    return [
      page,
      ...figures,
      {
        key: "clickPosition",
        label: t("bing.queries.clickPosition"),
        align: "right" as const,
      },
      trend(t("bing.pages.change")),
    ];
  }
  if (mode.value === "all") {
    return [
      page,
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
      trend(t("exports.columns.change7d")),
    ];
  }
  return [page, ...figures, trend(t("exports.columns.change7d"))];
});

const initialSort = computed(() => ({
  columnKey: mode.value === "all" ? "gClicks" : "clicks",
  direction: "desc" as const,
}));

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const sortValueFor = (row: Record<string, TableCellValue>, columnKey: string) =>
  row[`${columnKey}Sort`];

const description = computed(() => {
  if (mode.value === "bing") {
    const bingCount = readyCount(
      tableState.value,
      bingPages.value.length,
      locale.value,
    );
    const bingRange = t("searchConsole.range", {
      from: formatAxisDay(performanceFilters.value.startDate, locale.value),
      to: formatAxisDay(performanceFilters.value.endDate, locale.value),
    });
    return fullStop(
      `${t("searchConsole.pagesList.count", { count: bingCount, status: "" }, bingPages.value.length)} ${bingRange}`,
    );
  }
  const count = readyCount(pagesState.value, pages.value.length, locale.value);
  const status = activeHttpStatusFilter.value;
  const key = !status
    ? "count"
    : status === "unknown"
      ? "countUnknownStatus"
      : "countStatus";
  const subject = t(
    `searchConsole.pagesList.${key}`,
    { count, status },
    pages.value.length,
  );
  const range = t("searchConsole.range", {
    from: formatAxisDay(performanceFilters.value.startDate, locale.value),
    to: formatAxisDay(performanceFilters.value.endDate, locale.value),
  });
  return fullStop(`${subject} ${range}`);
});

const emptyText = computed(() =>
  mode.value === "bing"
    ? emptyRowsText({
        loaded: bingPages.value.length,
        noData: bingWeeksNone.value
          ? t("searchPerformance.bingMissing")
          : t("bing.pages.empty"),
        noMatch: t("list.noMatch"),
      })
    : emptyRowsText({
        loaded: pages.value.length,
        /* The server applies the HTTP filter, so an empty feed may be its doing. */
        serverFiltered: activeHttpStatusFilter.value !== null,
        noData: t("searchConsole.pagesList.empty"),
        noMatch: t("list.noMatch"),
      }),
);

/* A sum over both sources would count two units of time as one, so the
   combined table has none. */
const sumText = computed(() =>
  mode.value === "all"
    ? null
    : t("searchConsole.sumClicks", {
        count: formatInt(
          sumOf(
            (mode.value === "bing" ? bingListRows.value : filtered.value).map(
              (p) => p.clicks,
            ),
          ),
          locale.value,
        ),
      }),
);

const resetKey = computed(
  () =>
    `${filterQueryString.value}|${activeHttpStatusFilter.value ?? ""}|${search.value}|${mode.value}`,
);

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

const updateHttpStatusFilter = async (value: HttpStatusFilter) => {
  await navigateTo({
    path: route.path,
    query: {
      ...route.query,
      httpStatus: activeHttpStatusFilter.value === value ? undefined : value,
    },
  });
};

const pagePath = (page: { id: string; url: string }) =>
  localePath(`${projectPagePath(projectId, page)}?${filterQueryString.value}`);
/* The weekly history of a Bing URL that matches no project page. */
const bingPagePath = (url: string) =>
  localePath(
    `/project/${encodeURIComponent(projectId)}/search-console/bing-detail?${filterQueryString.value}&${new URLSearchParams({ url })}`,
  );

const pageTitle = (url: string, title?: string) => title ?? displayUrl(url);

const listTable = ref<{
  sortedRows: () => Array<Record<string, TableCellValue>>;
}>();

/* The table on screen: its filters, its sort, all of its pages. */
function exportCsv() {
  const sorted = listTable.value?.sortedRows() ?? [];
  const project = projects.value.find((item) => item.id === projectId);
  if (mode.value === "bing") {
    const bingRows = sorted.map((row) => {
      const p = bingListRows.value[Number(row.index)]!;
      return {
        url: p.url,
        clicks: p.clicks,
        impressions: p.impressions,
        ctr: p.ctr,
        position: p.position,
        clickPosition: p.clickPosition,
        change: knownChange(p.change),
      };
    });
    downloadFile(
      new Blob(
        [serializeCsv(bingPagesTable.columns, bingRows, (key) => t(key))],
        { type: "text/csv;charset=utf-8" },
      ),
      exportFileName(
        project?.name ?? "",
        bingPagesTable.key,
        performanceFilters.value.startDate,
        performanceFilters.value.endDate,
        "csv",
      ),
    );
    return;
  }
  /* Next to Bing the export is the Google table of the rows Google has. */
  const rows = sorted.flatMap((row) => {
    const p =
      mode.value === "all"
        ? mergedRows.value[Number(row.index)]!.google
        : filtered.value[Number(row.index)]!;
    if (!p) return [];
    return [
      {
        title: pageTitle(p.url, p.title),
        url: p.url,
        clicks: p.clicks,
        impressions: p.impressions,
        ctr: p.ctr,
        position: p.position,
        change: knownChange(p.change),
      },
    ];
  });
  downloadFile(
    new Blob([serializeCsv(gscPagesTable.columns, rows, (key) => t(key))], {
      type: "text/csv;charset=utf-8",
    }),
    exportFileName(
      project?.name ?? "",
      gscPagesTable.key,
      performanceFilters.value.startDate,
      performanceFilters.value.endDate,
      "csv",
    ),
  );
}

const statusDistribution = computed(
  () => pagesSummary.value.httpStatusDistribution,
);

// Spec 6.3 finding 2. Search-Console rows whose URL matches no page of this
// project are left out of the table entirely, so its clicks used to add up to
// less than the property's without anything on screen saying so. They are not
// folded into a page — there is no page to fold them into — they are declared.
const unattributedPageRows = computed(() => pagesSummary.value.unattributed);

const unattributedPageText = computed(() =>
  t("searchConsole.pagesList.unattributed", {
    clicks: formatInt(unattributedPageRows.value.clicks, locale.value),
    rows: formatInt(unattributedPageRows.value.rows, locale.value),
  }),
);

const HTTP_BUCKETS: HttpStatusFilter[] = [
  "2xx",
  "3xx",
  "4xx",
  "5xx",
  "unknown",
];

const stripItems = computed(() => [
  {
    key: "discovered",
    label: t("searchConsole.pagesList.discovered"),
    value: readyCount(
      pagesState.value,
      pagesSummary.value.totalDiscoveredPages,
      locale.value,
    ),
  },
  ...HTTP_BUCKETS.map((key) => ({
    key,
    label: key === "unknown" ? t("intent.unknown") : `HTTP ${key}`,
    value: readyCount(
      pagesState.value,
      statusDistribution.value[key],
      locale.value,
    ),
    pressed: activeHttpStatusFilter.value === key,
  })),
]);
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader
      :title="$t('nav.searchConsole.pages')"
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
          :disabled="tableState !== 'ready'"
          @click="exportCsv"
        >
          {{ $t("searchConsole.export") }}
        </RhButton>
      </template>
    </RhPageHeader>

    <AppBingReauthNotice
      v-if="needsReconnect"
      class="mt-[26px]"
      :project-id="projectId"
      :since="bingConnection?.reauthRequiredAt ?? null"
    />

    <RhFilterStrip
      v-if="mode !== 'bing'"
      class="mt-[26px]"
      :label="$t('searchConsole.pagesList.statusFilter')"
      :items="stripItems"
      @toggle="updateHttpStatusFilter($event as HttpStatusFilter)"
    />

    <RhFilterBar :class="mode === 'bing' ? 'mt-[26px]' : 'mt-[22px]'">
      <AppSourceSwitch v-model="source" :available="bingAvailable" />
      <RhSearchField
        v-model="search"
        :label="$t('searchConsole.pagesList.filter')"
      />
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
          variant="secondary"
          :to="
            localePath(
              `/project/${projectId}/onpage/pages/groups?${filterQueryString}`,
            )
          "
        >
          {{ $t("nav.onpage.pageGroups") }}
        </RhButton>
      </template>
    </RhFilterBar>

    <RhListTable
      :key="`pages-${mode}`"
      ref="listTable"
      class="mt-3.5"
      :columns="pageColumns"
      :rows="pageRows"
      :state="tableState"
      :nulls-last="mode !== 'google'"
      :reset-key="resetKey"
      :sum-text="sumText"
      :total-text="mode === 'google' ? null : bingTopText"
      :row-to="rowDestination"
      :sort-value-for="sortValueFor"
      :initial-sort="initialSort"
      :empty-text="emptyText"
      :labels="listLabels"
    >
      <template #cell-page="{ row }">
        <span class="flex items-center gap-2">
          <span class="rh-clip rh-clip-min" :title="String(row.page)">
            {{ row.page }}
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
      <template #cell-trend="{ row }">
        <AppRankDeltaCell
          :change="row.trend as NullableNumber"
          :locale="locale"
        />
      </template>
      <template
        v-if="
          mode !== 'bing' &&
          pagesState === 'ready' &&
          unattributedPageRows.rows > 0
        "
        #note
      >
        <p class="border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2">
          {{ unattributedPageText }}
        </p>
      </template>
    </RhListTable>
  </div>
</template>
