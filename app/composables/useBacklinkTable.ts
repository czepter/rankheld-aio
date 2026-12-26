/**
 * One paid backlink table: the loaded rows, the requested view and the flow
 * between them. Every change of the view is priced first; a cached one runs at
 * once. Nothing loads by itself.
 *
 * Two orders (RANKH-170): the load view's `sort` goes to the provider and stays
 * as long as target, filters, mode and spam switch stay; it is what the pages
 * are numbered by. The display sort orders every loaded row in the browser,
 * and the display pages cut them: sorting, paging and the page size of the
 * display cost nothing. More rows come only from `loadMore`, always the page
 * after the loaded ones in the load view's sort and size, so the offsets fit.
 * A new view (filters, mode, spam) is loaded in the display sort, which stays.
 */
import { computed, nextTick, reactive, ref, shallowRef } from "vue";

import { usePaidAction } from "~/composables/usePaidAction";
import type { PaidEstimate } from "~/composables/usePaidAction";
import {
  defaultView,
  failureOf,
  failureText,
  tableBody,
  viewChange,
} from "~/utils/backlinks-view";
import type {
  BacklinkSort,
  BacklinkTarget,
  BacklinkView,
} from "~/utils/backlinks-view";
import type {
  BacklinkDomainRow,
  BacklinkLinkRow,
  BacklinkPageRow,
  BacklinkTablePage,
} from "~~/shared/types/backlink-tables";
import type { BacklinkTableName } from "~~/shared/utils/backlink-table-limits";
import {
  sortBacklinkRows,
  uniqueBacklinkRows,
} from "~~/shared/utils/backlink-table-rows";

const ROUTES: Record<BacklinkTableName, string> = {
  links: "links",
  referring_domains: "referring-domains",
  pages: "pages",
};

/** `more` adds the next page to the loaded ones; anything else replaces them. */
type Request = {
  target: BacklinkTarget;
  view: BacklinkView;
  kind?: "more";
};

type PageMeta = Pick<
  BacklinkTablePage<unknown>,
  "costUsd" | "cached" | "fetchedAt" | "stale"
>;

const sameView = (a: BacklinkView, b: BacklinkView) =>
  JSON.stringify({ ...a, page: 0 }) === JSON.stringify({ ...b, page: 0 });

export function useBacklinkTable<
  Row extends BacklinkLinkRow | BacklinkDomainRow | BacklinkPageRow,
>(options: {
  projectId: string;
  table: BacklinkTableName;
  target: () => BacklinkTarget | null;
  includeSpam: () => boolean;
  onFailure?: (code: string) => void;
}) {
  const { projectId, table } = options;
  const { t } = useI18n();
  const base = `/api/projects/${encodeURIComponent(projectId)}/research/backlinks`;

  /** The last answer: its date, price, total and its own page of rows. */
  const result = shallowRef<
    (BacklinkTablePage<Row> & { isOwnDomain?: boolean }) | null
  >(null);
  /** The load view of the loaded rows; `page` is the first page loaded. */
  const shown = ref<BacklinkView | null>(null);
  const shownTarget = shallowRef<BacklinkTarget | null>(null);
  const request = shallowRef<Request | null>(null);
  /** Page numbers bought or read for the shown view: the free export. */
  const loadedPages = ref<number[]>([]);
  /** The rows of each loaded page, as the provider sent them. */
  const pageRows = shallowRef(new Map<number, Row[]>());
  /** Price, origin and date of each loaded page. */
  const pageMeta = shallowRef(new Map<number, PageMeta>());
  /** A reopened search whose answer is gone: it can be bought again. */
  const expired = shallowRef<Request | null>(null);
  const reopening = ref(false);

  /* What the browser shows. `sort` null follows the load view. */
  const display = reactive({
    sort: null as BacklinkSort | null,
    page: 1,
    pageSize: null as number | null,
  });

  function show(next: Request, answer: BacklinkTablePage<Row>) {
    const adds =
      next.kind === "more" &&
      shown.value !== null &&
      sameView(shown.value, next.view);
    const map = adds ? new Map(pageRows.value) : new Map<number, Row[]>();
    map.set(answer.page, answer.rows);
    pageRows.value = map;
    const meta = adds ? new Map(pageMeta.value) : new Map<number, PageMeta>();
    const { costUsd, cached, fetchedAt, stale } = answer;
    meta.set(answer.page, { costUsd, cached, fetchedAt, stale });
    pageMeta.value = meta;
    loadedPages.value = adds
      ? [...new Set([...loadedPages.value, answer.page])]
      : [answer.page];
    result.value = answer;
    if (!adds) {
      shown.value = next.view;
      display.page = 1;
    }
    shownTarget.value = next.target;
    expired.value = null;
  }

  async function errorSentence(error: unknown) {
    const failure = await failureOf(error);
    options.onFailure?.(failure.code);
    return failureText(failure);
  }

  /* The confirm bar takes its sentence synchronously: it is worked out while
     the failing request is still in hand. */
  let sentence: string | undefined;
  async function remember(error: unknown): Promise<never> {
    const text = await errorSentence(error);
    sentence = text ? t(text.key, text.params ?? {}) : undefined;
    throw error;
  }

  const paid = usePaidAction<Request, PaidEstimate, BacklinkTablePage<Row>>({
    projectId,
    input: () => request.value!,
    estimate: (input) => {
      sentence = undefined;
      return $fetch<PaidEstimate>(`${base}/estimate`, {
        method: "POST",
        body: { kind: table, ...tableBody(input.target, input.view) },
      }).catch(remember);
    },
    run: (input, consent) => {
      sentence = undefined;
      return $fetch<BacklinkTablePage<Row>>(`${base}/${ROUTES[table]}`, {
        method: "POST",
        body: { ...tableBody(input.target, input.view), ...consent },
      }).catch(remember);
    },
    onDone: (answer) => show(request.value!, answer),
    errorText: () => sentence,
  });

  /* The shown view, or the default one before the first load. */
  const current = () =>
    shown.value ?? defaultView(table, options.includeSpam());

  async function ask(next: Request) {
    request.value = next;
    /* The paid action closes on a new input; let it do so before opening. */
    await nextTick();
    await paid.open();
  }

  /**
   * Prices a new view from its first page and, when it costs nothing, runs it.
   * It is loaded in the display sort unless the patch names one.
   */
  async function load(patch: Partial<BacklinkView> = {}) {
    const target = options.target();
    if (!target) return;
    const view: BacklinkView = {
      ...current(),
      includeSpam: options.includeSpam(),
      sort: display.sort ?? current().sort,
      page: 1,
      ...patch,
    };
    await ask({ target, view });
  }

  /** "Aktualisieren": the first page again, in the load view's own sort. The pages after it are dropped, so old and new rows never mix. */
  async function refresh() {
    if (!shown.value) return;
    await load({ sort: shown.value.sort, page: shown.value.page });
  }

  // ---------------------------------------------------------------------------
  // The loaded rows and their display

  /** Every loaded row once, in the order of the load view. */
  const rows = computed(() => {
    const view = shown.value;
    if (!view) return [] as Row[];
    const all = [...loadedPages.value]
      .sort((a, b) => a - b)
      .flatMap((page) => pageRows.value.get(page) ?? []);
    return uniqueBacklinkRows(table, view, all);
  });

  /** Rows the provider sent, repeats included: what the offsets count. */
  const received = computed(() =>
    loadedPages.value.reduce(
      (sum, page) => sum + (pageRows.value.get(page)?.length ?? 0),
      0,
    ),
  );
  const lastPage = computed(() => Math.max(0, ...loadedPages.value));

  const displaySort = computed(
    () => display.sort ?? shown.value?.sort ?? current().sort,
  );
  const displayPageSize = computed(
    () => display.pageSize ?? shown.value?.pageSize ?? 50,
  );
  const sortedRows = computed(() =>
    sortBacklinkRows(rows.value, displaySort.value),
  );
  const displayPages = computed(() =>
    Math.max(1, Math.ceil(rows.value.length / displayPageSize.value)),
  );
  const displayPage = computed(() =>
    Math.min(Math.max(display.page, 1), displayPages.value),
  );
  const visibleRows = computed(() =>
    sortedRows.value.slice(
      (displayPage.value - 1) * displayPageSize.value,
      displayPage.value * displayPageSize.value,
    ),
  );

  /**
   * What the loaded rows cost together and how old the oldest of their pages
   * is: stale when one page is, from the cache only when every page was.
   */
  const loaded = computed(() => {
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

  /** The provider has a page after the loaded ones. */
  const canLoadMore = computed(() => {
    const answer = result.value;
    const view = shown.value;
    if (!answer || !view) return false;
    const last = pageRows.value.get(lastPage.value) ?? [];
    if (last.length < view.pageSize) return false;
    if (lastPage.value + 1 > answer.maxPage) return false;
    return answer.total === null || received.value < answer.total;
  });
  /** Not every row of the view is loaded: sorting covers the loaded ones. */
  const partial = computed(() => {
    const total = result.value?.total;
    return (
      canLoadMore.value ||
      (total !== null && total !== undefined && received.value < total)
    );
  });

  /** Orders the loaded rows. Free: nothing is asked of the server. */
  function resort(sort: BacklinkSort) {
    display.sort = { ...sort };
    display.page = 1;
  }
  function setPage(page: number) {
    display.page = page;
  }
  function setPageSize(size: number) {
    display.pageSize = size;
    display.page = 1;
  }

  /** Prices the page after the loaded ones, same sort, same size. */
  async function loadMore() {
    const view = shown.value;
    const target = shownTarget.value ?? options.target();
    if (!view || !target || !canLoadMore.value) return;
    await ask({
      target,
      view: { ...view, page: lastPage.value + 1 },
      kind: "more",
    });
  }

  /** A paid search of the history, read from what is stored. Free. */
  async function reopen(view: BacklinkView) {
    const target = options.target();
    if (!target) return;
    reopening.value = true;
    try {
      const answer = await $fetch<BacklinkTablePage<Row>>(
        `${base}/tables/reopen`,
        { method: "POST", body: { table, ...tableBody(target, view) } },
      );
      display.sort = null;
      show({ target, view }, answer);
    } catch (error) {
      const failure = await failureOf(error);
      options.onFailure?.(failure.code);
      expired.value = { target, view };
    } finally {
      reopening.value = false;
    }
  }

  function reset() {
    paid.cancel();
    result.value = null;
    shown.value = null;
    shownTarget.value = null;
    request.value = null;
    expired.value = null;
    loadedPages.value = [];
    pageRows.value = new Map();
    pageMeta.value = new Map();
    display.sort = null;
    display.page = 1;
    display.pageSize = null;
  }

  const change = computed(() => {
    if (!request.value) return "first" as const;
    if (request.value.kind === "more") return "more" as const;
    return viewChange(shown.value, request.value.view);
  });

  return reactive({
    table,
    result,
    shown,
    shownTarget,
    request,
    change,
    paid,
    loadedPages,
    expired,
    reopening,
    rows,
    loaded,
    visibleRows,
    displaySort,
    displayPage,
    displayPageSize,
    displayPages,
    canLoadMore,
    partial,
    current,
    load,
    refresh,
    loadMore,
    resort,
    setPage,
    setPageSize,
    reopen,
    reset,
  });
}

export type BacklinkTable<
  Row extends BacklinkLinkRow | BacklinkDomainRow | BacklinkPageRow,
> = ReturnType<typeof useBacklinkTable<Row>>;
