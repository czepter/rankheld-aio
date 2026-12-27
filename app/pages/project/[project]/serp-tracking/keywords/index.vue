<script setup lang="ts">
import type {
  SerpFeatureFlag,
  TrackedKeywordCompetitorSummary,
  TrackedKeywordDto,
  TrackedKeywordListResponse,
} from "~~/shared/types/serp-rankings";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import type { BulkChange } from "~/utils/bulk-change";
import type { ShownBulkCostEstimate } from "~~/shared/utils/serp-cost-estimate";
import { MAX_BULK_TRACKED_KEYWORD_IDS } from "~~/shared/utils/tracked-keyword-bulk";
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { addedInPeriod } from "~/utils/added-in-period";
import {
  normalizeProjectPerformanceFilters,
  type ProjectPerformanceFilterQuery,
} from "~/utils/project-performance-filters";
import { projectPagePath } from "~/utils/project-page-paths";
import { emptyRowsText } from "~/utils/rh-list";
import { keywordChangeSortValue, keywordView } from "~/utils/serp-section";
import type { RankMovement } from "~~/shared/utils/rank-movement";
import { sectionState, type SectionState } from "~/utils/section-state";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";

// AppPrototypeDataTable's DataRow (Record<string, TableCellValue>) only
// covers string | number | null | string[] — narrower than the boolean and
// object fields this page's rows carry (active, pending, competitors) for
// its cell slots. Cast at the boundary rather than widening the shared
// table's cell type for one page.
type DataRow = Record<string, TableCellValue>;

// Vue's ESLint template parser sees bare `|` in template attributes as filter
// syntax (deprecated). Use aliases to avoid false positives on union types.
type NullableNumber = number | null;
type NullableString = string | null;
type NullableMovement = RankMovement | null;

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.serpTracking.keywords",
});

const route = useRoute();
const router = useRouter();
/* "?add=1" is how the header search opens the add dialog. The query goes away
   again, so that a reload does not open it a second time. */
const clearAddQuery = () =>
  router.replace({
    query: { ...route.query, add: undefined, keyword: undefined },
  });
/* "?keyword=" fills the dialog, as "Maßnahmen" links it. Read once: the query
   is gone as soon as the dialog is open. */
const addKeywords = ref(
  [route.query.keyword ?? []]
    .flat()
    .filter((value): value is string => typeof value === "string"),
);
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
/* Selecting rows only leads to writes. */
const { can } = useProjectCapabilities();

/* The quota line reads the forecast; reread it after every write. */
const refreshQuota = () => refreshNuxtData(serpCostForecastKey(projectId));

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const {
  data: response,
  status: keywordsStatus,
  refresh,
} = await useAsyncData(
  `project-tracked-keywords:${projectId}`,
  () =>
    $fetch<TrackedKeywordListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords`,
      fetchOptions,
    ),
  {
    default: (): TrackedKeywordListResponse => ({
      keywords: [],
      measurementDepth: 0,
    }),
  },
);

/* A refresh after a measurement or a bulk action must neither blank the table
   nor drop the selection, and a failed one leaves the default behind. So the
   page keeps the last answer that arrived. */
const loaded = shallowRef<TrackedKeywordDto[] | null>(null);
/* The depth the project measures at, from the same answer. */
const measurementDepth = ref(0);
watch(
  [keywordsStatus, response],
  () => {
    if (keywordsStatus.value === "success") {
      loaded.value = response.value.keywords;
      measurementDepth.value = response.value.measurementDepth;
    }
  },
  { immediate: true, flush: "sync" },
);
const data = computed(() => ({ keywords: loaded.value ?? [] }));
const listState = computed((): SectionState =>
  loaded.value ? "ready" : sectionState(keywordsStatus.value, null),
);
const refreshFailed = computed(
  () => loaded.value !== null && keywordsStatus.value === "error",
);

const { data: pageOptions, status: pageOptionsStatus } = await useAsyncData(
  `project-pages-options:${projectId}`,
  () =>
    $fetch<{ pages: { id: string; url: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] }) },
);

const { data: groupsData, status: groupsStatus } = await useAsyncData(
  `tracked-keyword-groups-options:${projectId}`,
  () =>
    $fetch<{ groups: { id: string; name: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

const { events: projectEvents } = useProjectEvents(projectId);
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => projectEvents.value.at(-1)?.timestamp,
  (timestamp) => {
    if (!timestamp) return;
    const latest = projectEvents.value.at(-1);
    if (
      latest?.type !== "serp-measurement-complete" &&
      latest?.type !== "serp-measurement-partial" &&
      latest?.type !== "serp-measurement-failed"
    ) {
      return;
    }

    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refresh();
    }, 1000);
  },
);

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});

/* Set by the links of the overview; the URL stays the source of truth. */
const activeView = computed(() =>
  keywordView(
    Array.isArray(route.query.view) ? route.query.view[0] : route.query.view,
    measurementDepth.value,
  ),
);

/* "Rankings" or the block matrix; both in the URL, so the overview can link
   straight to one block. */
const queryValue = (name: string) => {
  const value = route.query[name];
  return (Array.isArray(value) ? value[0] : value) ?? null;
};
const layout = computed({
  get: () => (queryValue("layout") === "blocks" ? "blocks" : "rankings"),
  set: (value: string) => {
    router.replace({
      query: {
        ...route.query,
        layout: value === "blocks" ? "blocks" : undefined,
        block: undefined,
      },
    });
  },
});
const blockFilter = computed({
  get: () => queryValue("block") ?? "all",
  set: (value: string) => {
    router.replace({
      query: { ...route.query, block: value === "all" ? undefined : value },
    });
  },
});
const layoutOptions = computed(() =>
  ["rankings", "blocks"].map((value) => ({
    value,
    label: t(`serpBlocks.layout.${value}`),
  })),
);

function clearView() {
  return router.replace({ query: { ...route.query, view: undefined } });
}

const search = ref("");
const statusFilter = ref<"active" | "paused" | "all">("active");
const groupFilter = ref<string>("all");
const frequencyFilter = ref<"all" | "low" | "medium" | "high">("all");

// A rank the table can sort numerically without the cell having to render it.
// Above any real position, so unlisted keywords land after every ranked one.
const UNRANKED_SORT_VALUE = 100_000;

const byVolumeDesc = (a: TrackedKeywordDto, b: TrackedKeywordDto) =>
  (b.searchVolume ?? 0) - (a.searchVolume ?? 0);

const visibleKeywords = computed(() => {
  const term = search.value.trim().toLowerCase();
  let rows = term
    ? data.value.keywords.filter((k) => k.keyword.toLowerCase().includes(term))
    : data.value.keywords;

  if (statusFilter.value === "active") rows = rows.filter((k) => k.active);
  if (statusFilter.value === "paused") rows = rows.filter((k) => !k.active);

  if (groupFilter.value === "ungrouped") {
    rows = rows.filter((k) => k.groupId === null);
  } else if (groupFilter.value !== "all") {
    rows = rows.filter((k) => k.groupId === groupFilter.value);
  }

  if (frequencyFilter.value !== "all") {
    rows = rows.filter((k) => k.fetchFrequency === frequencyFilter.value);
  }

  if (activeView.value) rows = rows.filter(activeView.value.matches);

  // Pre-sorting here is what gives the table its secondary sort: the sort in
  // AppPrototypeDataTable is stable, so this order survives as the tiebreak
  // whenever the active sort column produces a draw.
  return [...rows].sort(activeView.value?.sort ?? byVolumeDesc);
});

// Evaluated across every loaded keyword rather than the filtered subset, so
// filtering never adds or removes a column and reflows the whole table.
const hasAnyChange = computed(() =>
  data.value.keywords.some((k) => k.change !== null || k.movement !== null),
);

const latestMeasuredAt = computed(() => {
  const stamps = data.value.keywords
    .map((k) => k.lastMeasuredAt)
    .filter((value): value is string => value !== null);
  return stamps.length > 0 ? stamps.sort().at(-1)! : null;
});

// A badge is only informative where the filter admits both states. Under the
// default "active" filter it would be identical on every row.
const showsPausedBadge = computed(() => statusFilter.value !== "active");

// Keyed on what the project tracks, not on what ranks. A project tracking five
// competitors none of which rank anywhere still gets the column — an absent
// column would read as a missing feature rather than as "no overlap".
const hasCompetitors = computed(() =>
  data.value.keywords.some((k) => k.competitors.tracked > 0),
);

const keywordColumns = computed(() => [
  ...(can("project.write")
    ? [
        {
          key: "select",
          label: "",
          ariaLabel: t("serp.keywordsPage.columns.select"),
        },
      ]
    : []),
  {
    key: "keyword",
    label: t("serp.keywordsPage.columns.keyword"),
    clip: true,
  },
  {
    key: "position",
    label: t("serp.keywordsPage.columns.position"),
    align: "right" as const,
  },
  ...(hasAnyChange.value
    ? [
        {
          key: "change",
          label: t("serp.keywordsPage.columns.change"),
          align: "right" as const,
        },
      ]
    : []),
  {
    key: "volume",
    label: t("serp.keywordsPage.columns.volume"),
    align: "right" as const,
  },
  { key: "rankingPage", label: t("serp.keywordsPage.columns.rankingPage") },
  ...(hasCompetitors.value
    ? [{ key: "competitor", label: t("serp.keywordsPage.columns.competitor") }]
    : []),
  { key: "features", label: t("serp.keywordsPage.columns.serpFeatures") },
]);

// rankingPage is resolved server-side against every project page (canonical,
// www/slash-tolerant), so the cell links inward (/onpage/pages/:cuid) whenever
// the page exists at all; only a never-discovered URL falls back to off-site.
function rankingPageTo(k: TrackedKeywordDto) {
  if (!k.rankingPage) return null;
  return localePath(projectPagePath(projectId, k.rankingPage));
}

/* The list has no period filter of its own: the one a link of the overview
   carries, otherwise the default period. */
const period = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

function rowFor(k: TrackedKeywordDto) {
  return {
    id: k.id,
    select: "",
    keyword: k.keyword,
    isNew: addedInPeriod(k.addedOn, period.value),
    // The place itself ("Jena"); its region and country go into the tooltip.
    location: k.locationName?.split(",")[0] ?? String(k.locationCode),
    locationName: k.locationName?.replaceAll(",", ", ") ?? null,
    fetchFrequency: k.fetchFrequency,
    active: k.active,
    pending: k.pending,
    position: k.position,
    positionUnknown: k.positionUnknown,
    checkedDepth: k.checkedDepth,
    change: k.change,
    movement: k.movement,
    volume: k.searchVolume,
    rankingUrl: k.rankingUrl,
    rankingTitle: k.rankingPage?.title ?? k.rankingTitle,
    rankingPageTo: rankingPageTo(k),
    cannibalizationUrls: k.cannibalizationUrls,
    competitors: k.competitors,
    features: k.features,
  };
}

const keywordRows = computed(() => visibleKeywords.value.map(rowFor));

const listLabels = useRhListLabels();
const emptyText = computed(() =>
  emptyRowsText({
    loaded: data.value.keywords.length,
    noData: t("serp.keywordsPage.empty"),
    noMatch: t("list.noMatch"),
  }),
);

function rowHref(row: Record<string, unknown>) {
  return localePath(
    `/project/${projectId}/serp-tracking/rankings/${row.id as string}`,
  );
}

/* By position, unless the view orders by its movement as the overview does.
   Read once by the table, so a new view draws a new table (`tableKey`); a
   column the user picks then goes first. */
const initialSort = computed(
  () =>
    activeView.value?.initialSort ?? {
      columnKey: "position",
      direction: "asc" as const,
    },
);
const tableKey = computed(() => activeView.value?.key ?? "all");

/* Ranked keywords first, like the table's default sort. */
const matrixRows = computed(() =>
  visibleKeywords.value
    .map((keyword) => ({
      id: keyword.id,
      keyword: keyword.keyword,
      isNew: addedInPeriod(keyword.addedOn, period.value),
      position: keyword.position,
      href: rowHref({ id: keyword.id }),
    }))
    .sort(
      (a, b) =>
        (a.position ?? UNRANKED_SORT_VALUE) -
        (b.position ?? UNRANKED_SORT_VALUE),
    ),
);

function sortValueFor(row: Record<string, unknown>, columnKey: string) {
  if (columnKey === "change") {
    // "4 → 30+" has no difference, but lost at least 27 places at depth 30.
    return keywordChangeSortValue({
      change: row.change as number | null,
      movement: row.movement as RankMovement | null,
    });
  }
  if (columnKey === "position") {
    // Sorting the label would put "nicht gelistet" ahead of every number.
    return (row.position as number | null) ?? UNRANKED_SORT_VALUE;
  }
  if (columnKey === "rankingPage") {
    return (
      (row.rankingTitle as string | null) ?? (row.rankingUrl as string | null)
    );
  }
  if (columnKey === "competitor") {
    return (
      (row.competitors as TrackedKeywordCompetitorSummary).top?.rank ??
      UNRANKED_SORT_VALUE
    );
  }
  return undefined;
}

// Not a bad result, a missing one — it stays out of the ranking in both
// directions rather than winning or losing the sort.
function rowSortsLast(row: Record<string, unknown>) {
  return row.pending === true;
}

const selectedIds = ref<string[]>([]);

const allVisibleSelected = computed(
  () =>
    visibleKeywords.value.length > 0 &&
    selectedIds.value.length === visibleKeywords.value.length,
);

function toggleRow(id: string) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter((x) => x !== id)
    : [...selectedIds.value, id];
}

function toggleAllVisible() {
  selectedIds.value = allVisibleSelected.value
    ? []
    : visibleKeywords.value.map((k) => k.id);
}

// Rows can leave the visible set when a filter changes; a selection the user
// can no longer see must not silently receive a bulk write.
watch(visibleKeywords, (rows) => {
  const visible = new Set(rows.map((k) => k.id));
  selectedIds.value = selectedIds.value.filter((id) => visible.has(id));
});

function resetPopoverFilters() {
  groupFilter.value = "all";
  frequencyFilter.value = "all";
}

type BulkStatus =
  | { kind: "error" }
  | { kind: "none-updated" }
  | { kind: "group-rule-matched"; count: number };

const bulkStatus = ref<BulkStatus | null>(null);

// Cost effect of the current selection, shown in the bar before an action is
// picked. The bulk endpoints reject more than this many ids, so none is asked
// for beyond it.
const bulkEstimateBody = computed(() =>
  selectedIds.value.length > 0 &&
  selectedIds.value.length <= MAX_BULK_TRACKED_KEYWORD_IDS
    ? { action: "bulk", ids: selectedIds.value }
    : null,
);
const {
  estimate: bulkEstimate,
  failed: bulkEstimateFailed,
  pending: bulkEstimatePending,
} = useSerpCostEstimate<ShownBulkCostEstimate>(projectId, bulkEstimateBody);
const bulkEstimateReady = computed(
  () =>
    selectedIds.value.length > 0 &&
    selectedIds.value.length <= MAX_BULK_TRACKED_KEYWORD_IDS &&
    !bulkEstimatePending.value &&
    !bulkEstimateFailed.value &&
    bulkEstimate.value !== null,
);

const bulkStatusMessage = computed(() => {
  const status = bulkStatus.value;
  if (!status) return null;
  if (status.kind === "error")
    return t("serp.keywordsPage.bulkBar.errorUpdate");
  if (status.kind === "none-updated")
    return t("serp.keywordsPage.bulkBar.noneUpdated");
  return t("serp.keywordsPage.bulkBar.groupStillAssigned", {
    count: status.count,
  });
});

async function bulkPost(path: string, body: Record<string, unknown>) {
  const ids = selectedIds.value;
  if (ids.length === 0 || ids.length > MAX_BULK_TRACKED_KEYWORD_IDS) return;
  bulkStatus.value = null;
  try {
    const result = await $fetch<{ ok: boolean; updated: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${path}`,
      { method: "POST", body: { ids, ...body } },
    );
    selectedIds.value = [];
    void refreshQuota();
    await refresh();

    if (result.updated === 0) {
      bulkStatus.value = { kind: "none-updated" };
      return;
    }

    // "Remove group" only clears a manual pin — a keyword whose group is
    // resolved by a matching rule (see resolveTrackedKeywordGroup) reverts to
    // that same group right after refresh(). Surface how many of the
    // targeted keywords that happened to, distinct from a plain success.
    if (path === "bulk-group" && body.groupId === null) {
      const stillGrouped = data.value.keywords.filter(
        (k) => ids.includes(k.id) && k.groupId !== null,
      ).length;
      if (stillGrouped > 0) {
        bulkStatus.value = { kind: "group-rule-matched", count: stillGrouped };
      }
    }
  } catch {
    bulkStatus.value = { kind: "error" };
  }
}

const onBulkGroup = (groupId: string | null) =>
  bulkPost("bulk-group", { groupId });
const onBulkTargetPage = (targetPageId: string | null) =>
  bulkPost("bulk-target-page", { targetPageId });

/* A faster cadence and reactivating raise the monthly cost, so they go through
   the confirm step; it runs them right away when nothing gets more expensive. */
const pendingChange = ref<BulkChange | null>(null);
const selectedRows = computed(() =>
  data.value.keywords.filter((k) => selectedIds.value.includes(k.id)),
);
watch(selectedIds, () => {
  pendingChange.value = null;
});

function onBulkActive(active: boolean) {
  if (!active) return bulkPost("bulk-active", { active });
  if (!bulkEstimateReady.value) return;
  bulkStatus.value = null;
  pendingChange.value = { ids: selectedIds.value, active: true };
}

function onBulkFrequency(fetchFrequency: SerpFetchFrequency) {
  if (!bulkEstimateReady.value) return;
  bulkStatus.value = null;
  pendingChange.value = { ids: selectedIds.value, fetchFrequency };
}

async function onBulkConfirmed(updated: number, change: BulkChange) {
  pendingChange.value = null;
  selectedIds.value = [];
  void refreshQuota();
  await refresh();
  if (updated === 0) {
    bulkStatus.value = { kind: "none-updated" };
    return;
  }
  // Switching the filter to the written value brings the changed rows together.
  if (change.fetchFrequency) frequencyFilter.value = change.fetchFrequency;
}
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader :title="$t('serp.keywordsPage.title')">
      <template #actions>
        <AppTrackKeywordDialog
          :project-id="projectId"
          :default-open="route.query.add === '1'"
          :initial-keywords="addKeywords"
          @default-opened="clearAddQuery"
          @tracked="
            addKeywords = [];
            refresh();
            refreshQuota();
          "
        />
      </template>
    </RhPageHeader>
    <section class="mt-[26px] space-y-3.5">
      <AppSerpPausedNotice :project-id="projectId" />
      <AppProjectQuotaLine :project-id="projectId" class="text-[13px]" />

      <AppKeywordFilterBar
        v-model:search="search"
        v-model:status="statusFilter"
        v-model:group="groupFilter"
        v-model:frequency="frequencyFilter"
        :groups="groupsData.groups"
        :visible-count="visibleKeywords.length"
        :total-count="data.keywords.length"
        :last-measured-at="latestMeasuredAt"
        :counts-unavailable="listState !== 'ready'"
        @reset="resetPopoverFilters"
      />

      <RhSegmented
        v-model="layout"
        :options="layoutOptions"
        :label="$t('serpBlocks.layout.label')"
      />

      <div v-if="activeView">
        <RhButton
          variant="secondary"
          :aria-label="
            $t('serp.keywordsPage.view.clear', {
              view: $t(`serp.keywordsPage.view.${activeView.key}`, {
                depth: measurementDepth,
              }),
            })
          "
          @click="clearView"
        >
          {{
            $t(`serp.keywordsPage.view.${activeView.key}`, {
              depth: measurementDepth,
            })
          }}
          ✕
        </RhButton>
      </div>

      <p v-if="refreshFailed" class="text-xs text-destructive" role="alert">
        {{ $t("listPages.keywords.refreshFailed") }}
      </p>
      <p
        v-if="groupsStatus === 'error' || pageOptionsStatus === 'error'"
        class="text-xs text-destructive"
        role="alert"
      >
        {{ $t("listPages.keywords.optionsFailed") }}
      </p>

      <AppSerpBlockMatrix
        v-if="layout === 'blocks'"
        v-model:block="blockFilter"
        :project-id="projectId"
        :keywords="matrixRows"
      />

      <template v-else>
        <p
          v-if="listState === 'ready' && !hasAnyChange"
          class="text-xs text-muted-foreground"
        >
          {{ $t("serp.keywordsPage.deltaColumn.pendingSecondMeasurement") }}
        </p>

        <p
          v-if="bulkStatusMessage"
          :role="bulkStatus?.kind === 'error' ? 'alert' : 'status'"
          :class="
            bulkStatus?.kind === 'error'
              ? 'text-xs text-destructive'
              : 'text-xs text-muted-foreground'
          "
        >
          {{ bulkStatusMessage }}
        </p>

        <AppKeywordBulkActionBar
          v-if="selectedIds.length > 0"
          :count="selectedIds.length"
          :max-count="MAX_BULK_TRACKED_KEYWORD_IDS"
          :groups="groupsData.groups"
          :pages="pageOptions.pages"
          :estimate="bulkEstimate"
          :estimate-pending="bulkEstimatePending"
          :estimate-failed="bulkEstimateFailed"
          @assign-group="onBulkGroup"
          @assign-target-page="onBulkTargetPage"
          @set-frequency="onBulkFrequency"
          @set-active="onBulkActive"
          @clear="selectedIds = []"
        />

        <AppKeywordBulkConfirm
          v-if="pendingChange"
          :key="JSON.stringify(pendingChange)"
          :project-id="projectId"
          :change="pendingChange"
          :rows="selectedRows"
          @done="onBulkConfirmed"
          @closed="pendingChange = null"
        />

        <label
          v-if="can('project.write')"
          class="flex w-fit items-center gap-1.5 text-xs text-muted-foreground"
        >
          <input
            type="checkbox"
            :checked="allVisibleSelected"
            class="size-4 rounded border-border"
            @change="toggleAllVisible"
          />
          {{ $t("serp.keywordsPage.selectAllVisible") }}
        </label>

        <!-- Not paginated: "select all visible" means every filtered row. -->
        <RhListTable
          :key="tableKey"
          :columns="keywordColumns"
          :rows="keywordRows as unknown as DataRow[]"
          :state="listState"
          :page-size="0"
          :labels="listLabels"
          :empty-text="emptyText"
          :row-href="rowHref"
          link-column-key="keyword"
          :sort-value-for="sortValueFor"
          :row-sorts-last="rowSortsLast"
          :initial-sort="initialSort"
        >
          <template #cell-select="{ row }">
            <input
              type="checkbox"
              :checked="selectedIds.includes(row.id as string)"
              :aria-label="row.keyword as string"
              class="relative z-10 size-4 rounded border-border"
              @click.stop
              @change="toggleRow(row.id as string)"
            />
          </template>
          <template #cell-keyword="{ row }">
            <span class="rh-clip-min block">
              <span class="flex items-center gap-1.5">
                <span
                  class="rh-clip font-medium text-foreground"
                  :title="row.keyword as string"
                  >{{ row.keyword }}</span
                >
                <AppNewBadge v-if="(row.isNew as unknown) === true" />
                <span
                  v-if="showsPausedBadge && (row.active as unknown) === false"
                  class="rounded-full border border-border px-1.5 text-[10px] text-muted-foreground"
                  >{{ $t("serp.keywordsPage.statusFilterPaused") }}</span
                >
              </span>
              <span class="rh-clip text-xs text-muted-foreground">
                <span
                  :title="(row.locationName as NullableString) ?? undefined"
                  >{{ row.location }}</span
                >
                ·
                {{
                  $t(`serp.keywordsPage.frequencyLabels.${row.fetchFrequency}`)
                }}
              </span>
            </span>
          </template>
          <template #cell-position="{ row }">
            <AppKeywordRankCell
              :position="row.position as NullableNumber"
              :pending="row.pending as unknown as boolean"
              :position-unknown="row.positionUnknown as unknown as boolean"
              :checked-depth="row.checkedDepth as NullableNumber"
            />
          </template>
          <template #cell-change="{ row }">
            <AppKeywordChangeCell
              :change="row.change as NullableNumber"
              :movement="row.movement as unknown as NullableMovement"
            />
          </template>
          <template #cell-volume="{ row }">
            <AppSearchVolumeCell :volume="row.volume as NullableNumber" />
          </template>
          <template #cell-rankingPage="{ row }">
            <div class="rh-clip-box rh-clip-min">
              <AppRankingPageCell
                :url="row.rankingUrl as NullableString"
                :title="row.rankingTitle as NullableString"
                :to="row.rankingPageTo as NullableString"
                :cannibalization-urls="row.cannibalizationUrls as string[]"
                title-in-tooltip
              />
            </div>
          </template>
          <template #cell-competitor="{ row }">
            <AppKeywordCompetitorCell
              :summary="
                row.competitors as unknown as TrackedKeywordCompetitorSummary
              "
            />
          </template>
          <template #cell-features="{ row }">
            <AppKeywordSerpFeatureCell
              :features="row.features as SerpFeatureFlag[]"
            />
          </template>
        </RhListTable>
      </template>
    </section>
  </div>
</template>
