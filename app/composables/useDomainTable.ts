/**
 * Loaded rows and client-side display state of the domain research table
 * (RANKH-171).
 *
 * Two orders: `loadedSort` (on `shown.view.sort`) is what the provider pages
 * were fetched with and stays intact while the user loads more pages so server
 * offsets never drift. `displaySort` orders every loaded row in the browser
 * for free, and `displayPage` / `displayPageSize` paginate those loaded rows
 * for free. Starting a new list (search, filter change, tab switch, or the
 * cost-confirmed "load top for sort" action) replaces the loaded pages.
 */
import { computed, reactive, ref, shallowRef } from "vue";

import type { DomainSearch, DomainView } from "~/utils/research-domain";
import type {
  DomainKeywordRow,
  DomainKeywordsResult,
  DomainPageRow,
  DomainPageSize,
  DomainPagesResult,
  DomainSort,
} from "~~/shared/types/domain-research";
import {
  sortDomainKeywordRows,
  sortDomainPageRows,
  uniqueDomainKeywordRows,
  uniqueDomainPageRows,
} from "~~/shared/utils/domain-research-rows";

export type DomainTableAnswer = DomainKeywordsResult | DomainPagesResult;
export type DomainTableRow = DomainKeywordRow | DomainPageRow;

const MAX_DOMAIN_PAGE = 10_000;

type PageMeta = Pick<
  DomainTableAnswer,
  "costUsd" | "cached" | "fetchedAt" | "stale"
>;

const listIdentity = (search: DomainSearch, view: DomainView) =>
  JSON.stringify([
    search,
    view.tab,
    view.sort,
    view.filters,
    view.search,
    view.pageSize,
  ]);

export function useDomainTable() {
  /** The search and server load view of the currently loaded pages. */
  const shown = ref<{ search: DomainSearch; view: DomainView } | null>(null);
  /** The most recent server answer (carries total, market, target). */
  const lastAnswer = shallowRef<DomainTableAnswer | null>(null);
  /** Server page number -> raw rows returned for that page. */
  const pageRows = shallowRef(new Map<number, DomainTableRow[]>());
  /** Server page number -> provenance metadata for that page. */
  const pageMeta = shallowRef(new Map<number, PageMeta>());
  /** Sorted unique server page numbers currently loaded. */
  const loadedPages = ref<number[]>([]);

  /** Client-side display state. `null` follows the loaded view. */
  const display = reactive({
    sort: null as DomainSort<string> | null,
    page: 1,
    pageSize: null as DomainPageSize | null,
  });

  /**
   * Stores a server table answer.
   * - `mode === "more"`: appends the page to the loaded set when it belongs to
   *   the same server list, preserving `display.sort` and `display.page`.
   * - `mode === "replace"`: starts a fresh list from this answer and aligns
   *   `display.sort` to the answer's sort.
   */
  function applyAnswer(
    search: DomainSearch,
    view: DomainView,
    answer: DomainTableAnswer,
    mode: "replace" | "more" = "replace",
  ) {
    const before = shown.value;
    const adds =
      mode === "more" &&
      before !== null &&
      listIdentity(before.search, before.view) === listIdentity(search, view);

    const nextRows = adds
      ? new Map(pageRows.value)
      : new Map<number, DomainTableRow[]>();
    nextRows.set(answer.page, answer.rows);
    pageRows.value = nextRows;

    const nextMeta = adds
      ? new Map(pageMeta.value)
      : new Map<number, PageMeta>();
    const { costUsd, cached, fetchedAt, stale } = answer;
    nextMeta.set(answer.page, { costUsd, cached, fetchedAt, stale });
    pageMeta.value = nextMeta;

    loadedPages.value = adds
      ? [...new Set([...loadedPages.value, answer.page])].sort((a, b) => a - b)
      : [answer.page];

    lastAnswer.value = answer;
    if (!adds) {
      shown.value = { search, view };
      display.sort = null;
      display.page = 1;
      if (mode === "replace" && before?.view.tab !== view.tab) {
        display.pageSize = null;
      }
    }
  }

  /** All loaded rows in server page order, deduplicated by stable row key. */
  const rows = computed<DomainTableRow[]>(() => {
    const current = shown.value;
    if (!current) return [];
    const combined = loadedPages.value.flatMap(
      (page) => pageRows.value.get(page) ?? [],
    );
    return current.view.tab === "keywords"
      ? uniqueDomainKeywordRows(combined as DomainKeywordRow[])
      : uniqueDomainPageRows(combined as DomainPageRow[]);
  });

  /** Total raw rows received from the provider (repeats included), matching server offsets. */
  const received = computed(() =>
    loadedPages.value.reduce(
      (sum, page) => sum + (pageRows.value.get(page)?.length ?? 0),
      0,
    ),
  );

  const lastPage = computed(() =>
    loadedPages.value.length ? Math.max(...loadedPages.value) : 0,
  );

  const loadedSort = computed<DomainSort<string>>(
    () => shown.value?.view.sort ?? { key: "traffic", dir: "desc" },
  );

  const displaySort = computed<DomainSort<string>>(
    () => display.sort ?? loadedSort.value,
  );

  const sortDiffers = computed(
    () =>
      displaySort.value.key !== loadedSort.value.key ||
      displaySort.value.dir !== loadedSort.value.dir,
  );

  const sortedRows = computed<DomainTableRow[]>(() => {
    const current = shown.value;
    if (!current) return [];
    return current.view.tab === "keywords"
      ? sortDomainKeywordRows(
          rows.value as DomainKeywordRow[],
          displaySort.value,
        )
      : sortDomainPageRows(rows.value as DomainPageRow[], displaySort.value);
  });

  const displayPageSize = computed<DomainPageSize>(
    () => display.pageSize ?? shown.value?.view.pageSize ?? 100,
  );

  const displayPages = computed(() =>
    Math.max(1, Math.ceil(sortedRows.value.length / displayPageSize.value)),
  );

  const displayPage = computed(() =>
    Math.min(Math.max(display.page, 1), displayPages.value),
  );

  const visibleRows = computed<DomainTableRow[]>(() =>
    sortedRows.value.slice(
      (displayPage.value - 1) * displayPageSize.value,
      displayPage.value * displayPageSize.value,
    ),
  );

  const total = computed(() => lastAnswer.value?.total ?? 0);

  /** True when the provider has a next page after the currently loaded pages. */
  const canLoadMore = computed(() => {
    const answer = lastAnswer.value;
    const current = shown.value;
    if (!answer || !current || lastPage.value === 0) return false;
    const last = pageRows.value.get(lastPage.value) ?? [];
    if (last.length < current.view.pageSize) return false;
    if (lastPage.value + 1 > MAX_DOMAIN_PAGE) return false;
    return received.value < answer.total;
  });

  /** Rows the next paid "Load more" request asks for; 0 when no more pages exist. */
  const moreSize = computed(() =>
    canLoadMore.value && shown.value ? shown.value.view.pageSize : 0,
  );

  /** True when only a subset of all matching rows is loaded in the browser. */
  const partial = computed(() => {
    const answer = lastAnswer.value;
    if (!answer || !shown.value || rows.value.length === 0) return false;
    return canLoadMore.value || received.value < answer.total;
  });

  /**
   * True when the dedicated "Load top for sort from all" action is useful:
   * only a subset of rows is loaded AND either the chosen sort differs from
   * the loaded server sort or page 1 is not loaded.
   */
  const canLoadTopForSort = computed(
    () =>
      partial.value && (sortDiffers.value || !loadedPages.value.includes(1)),
  );

  /** Combined provenance across all loaded pages. */
  const loadedMeta = computed(() => {
    const pages = [...pageMeta.value.values()];
    if (!pages.length) return null;
    const costs = pages.map((page) => page.costUsd);
    return {
      costUsd: costs.some((cost) => cost === null)
        ? null
        : Math.round(
            costs.reduce<number>((sum, cost) => sum + cost!, 0) * 1e6,
          ) / 1e6,
      cached: pages.every((page) => page.cached),
      stale: pages.some((page) => page.stale),
      fetchedAt: pages
        .map((page) => page.fetchedAt)
        .reduce((oldest, date) => (date < oldest ? date : oldest)),
    };
  });

  /** Reorders all loaded rows in the browser immediately; free. */
  function resort(sort: DomainSort<string>) {
    display.sort = { key: sort.key, dir: sort.dir };
    display.page = 1;
  }

  /** Switches display page over the loaded rows; free. */
  function setPage(page: number) {
    display.page = page;
  }

  /** Changes display page size over the loaded rows; free. */
  function setPageSize(size: DomainPageSize) {
    display.pageSize = size;
    display.page = 1;
  }

  /** Marks saved keywords across every loaded page in place. */
  function markKeywordsSaved(keywords: readonly string[]) {
    if (shown.value?.view.tab !== "keywords" || keywords.length === 0) return;
    const savedSet = new Set(keywords);
    const updated = new Map<number, DomainTableRow[]>();
    for (const [page, list] of pageRows.value.entries()) {
      updated.set(
        page,
        (list as DomainKeywordRow[]).map((row) =>
          savedSet.has(row.keyword) ? { ...row, saved: true } : row,
        ),
      );
    }
    pageRows.value = updated;
  }

  function reset() {
    shown.value = null;
    lastAnswer.value = null;
    pageRows.value = new Map();
    pageMeta.value = new Map();
    loadedPages.value = [];
    display.sort = null;
    display.page = 1;
    display.pageSize = null;
  }

  return reactive({
    shown,
    lastAnswer,
    loadedPages,
    rows,
    received,
    lastPage,
    loadedSort,
    displaySort,
    sortDiffers,
    sortedRows,
    displayPage,
    displayPageSize,
    displayPages,
    visibleRows,
    total,
    canLoadMore,
    moreSize,
    partial,
    canLoadTopForSort,
    loadedMeta,
    applyAnswer,
    resort,
    setPage,
    setPageSize,
    markKeywordsSaved,
    reset,
  });
}

export type DomainTableState = ReturnType<typeof useDomainTable>;
