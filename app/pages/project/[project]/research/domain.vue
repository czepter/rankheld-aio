<script setup lang="ts">
/* Domain research (RANKH-52): what a domain, folder or address ranks for.
   Every fetch from the provider goes through a confirm bar; a cached or stored
   answer opens at once. */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";

import { useDomainTable } from "~/composables/useDomainTable";
import { usePaidAction, type CostConsent } from "~/composables/usePaidAction";
import { usePriceFacts } from "~/composables/usePriceFacts";
import { useResearchHistory } from "~/composables/useResearchHistory";
import { useResearchMarket } from "~/composables/useResearchMarket";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { lockedReasonKey } from "~/utils/locked-reason";
import {
  defaultView,
  filtersFor,
  noFilters,
  queryFromView,
  tableBody,
  viewFromParams,
  viewFromQuery,
  type DomainSearch,
  type DomainTab,
  type DomainView,
} from "~/utils/research-domain";
import {
  addQuotes,
  errorData,
  formatDay,
  formatNumber,
  freeWhenCached,
  isFreeQuote,
  relativeTime,
  type Quote,
} from "~/utils/research-ui";
import {
  countFilterConditions,
  type CountableFilters,
} from "~~/shared/utils/domain-research-filters";
import { LABS_MAX_FILTER_CONDITIONS } from "~~/shared/utils/domain-research-prices";
import {
  isResearchScope,
  parseResearchTarget,
  RESEARCH_SCOPES,
  type ResearchScope,
} from "~~/shared/utils/research-target";
import {
  domainKeywordsTable,
  type DomainKeywordExportRow,
} from "~~/shared/exports/domain-keywords";
import {
  domainPagesTable,
  type DomainPageExportRow,
} from "~~/shared/exports/domain-pages";
import { serializeCsv, serializeTsv } from "~~/shared/utils/table-export";
import type {
  DomainKeywordRow,
  DomainKeywordsResult,
  DomainOverviewResult,
  DomainPageRow,
  DomainPagesResult,
  DomainSearchParams,
} from "~~/shared/types/domain-research";
import type { ResearchSearchSummary } from "~~/shared/types/research-history";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "research.domain.title",
});

type Estimate = Quote & { cached?: boolean };
type Table = DomainKeywordsResult | DomainPagesResult;

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t, locale } = useI18n();

const projectId = String(route.params.project);
const projectApi = `/api/projects/${encodeURIComponent(projectId)}`;
const api = `${projectApi}/research/domain`;
const link = (path: string) => localePath(`/project/${projectId}${path}`);

const post = <T,>(url: string, body: unknown) =>
  $fetch<T>(url, { method: "POST", body: body as Record<string, unknown> });

const query = route.query as Record<string, unknown>;
const history = useResearchHistory(projectId, "domain");
const market = useResearchMarket(projectId, {
  locationCode: Number(query.loc) || undefined,
  languageCode: typeof query.lang === "string" ? query.lang : undefined,
});
const marketOpen = ref(false);
const { can } = useProjectCapabilities();
const priceFacts = usePriceFacts();

/* The query card. */
const input = ref(typeof query.target === "string" ? query.target : "");
const pickedScope = ref<ResearchScope | null>(
  isResearchScope(query.scope) ? query.scope : null,
);
const touched = ref(false);
const parsed = computed(() =>
  parseResearchTarget(input.value, pickedScope.value ?? undefined),
);
const scope = computed(() =>
  parsed.value.ok
    ? parsed.value.target.scope
    : (pickedScope.value ?? "subdomains"),
);
const inputError = computed(() =>
  touched.value && input.value.trim() && !parsed.value.ok
    ? t(`research.target.reason.${parsed.value.reason}`)
    : null,
);
const draft = computed<DomainSearch | null>(() =>
  parsed.value.ok
    ? {
        target: input.value.trim(),
        scope: parsed.value.target.scope,
        locationCode: market.locationCode.value,
        languageCode: market.languageCode.value,
      }
    : null,
);

/* What is on screen. */
const tableState = useDomainTable();
const shown = computed(() => tableState.shown);
const overview = ref<DomainOverviewResult | null>(null);
const table = computed(() => tableState.lastAnswer);
const totals = ref<Partial<Record<DomainTab, number>>>({});
const selected = ref<string[]>([]);
const loading = ref(false);
const message = ref<{ tone: "info" | "bad"; text: string } | null>(null);

const view = computed(
  () => tableState.shown?.view ?? viewFromQuery(route.query as never),
);
const keywordRows = computed<DomainKeywordRow[]>(() =>
  view.value.tab === "keywords"
    ? (tableState.visibleRows as DomainKeywordRow[])
    : [],
);
const pageRows = computed<DomainPageRow[]>(() =>
  view.value.tab === "pages" ? (tableState.visibleRows as DomainPageRow[]) : [],
);
const host = computed(() => overview.value?.target.host ?? "");

function show(
  search: DomainSearch,
  next: DomainView,
  answer: { overview?: DomainOverviewResult; table: Table },
  mode: "replace" | "more" = "replace",
) {
  const before = tableState.shown;
  if (answer.overview) {
    overview.value = answer.overview;
    if (!before || before.search.target !== search.target) totals.value = {};
  }
  tableState.applyAnswer(search, next, answer.table, mode);
  totals.value = { ...totals.value, [next.tab]: answer.table.total };
  if (mode === "replace") {
    selected.value = [];
    draftView.value = copyView(next);
    void router.replace({ query: queryFromView(search, next) });
  }
  message.value = null;
  void history.refresh();
}

/* The filter row edits a copy; "Anwenden" asks for it. */
const copyView = (v: DomainView): DomainView =>
  JSON.parse(JSON.stringify(v)) as DomainView;
const draftView = ref<DomainView>(viewFromQuery(query));
const conditions = computed(() =>
  countFilterConditions(
    {
      ...filtersFor(view.value.tab, draftView.value.filters),
      search: draftView.value.search,
    } as CountableFilters,
    shown.value?.search.scope ?? scope.value,
    view.value.tab,
  ),
);
const tooMany = computed(() => conditions.value > LABS_MAX_FILTER_CONDITIONS);
const mobileFilters = ref(false);

async function quote(
  kind: "overview" | DomainTab,
  search: DomainSearch,
  v: DomainView,
): Promise<Estimate> {
  const body =
    kind === "overview"
      ? { kind, ...search }
      : { kind, ...tableBody(search, v) };
  return freeWhenCached(await post<Estimate>(`${api}/estimate`, body));
}

/* Each call is capped at its own price; hidden amounts send `confirmed`. */
const cap = (consent: CostConsent, part: Estimate | undefined) =>
  consent.maxCostUsd === undefined || typeof part?.maxUsd !== "number"
    ? consent
    : { maxCostUsd: part.maxUsd };

function errorText(error: unknown) {
  const { code, data } = errorData(error);
  if (code === "market_not_covered") return t("research.shared.marketRefused");
  if (code === "invalid_target") {
    return t(`research.target.reason.${String(data.reason)}`);
  }
  if (code === "too_many_filters") {
    return t("research.domain.tooMany", {
      count: data.count,
      limit: data.limit,
    });
  }
  return undefined;
}

/* A new search: the totals and the first page, behind one price. */
type SearchInput = { search: DomainSearch; view: DomainView };
let nextView: DomainView | null = null;
const searchView = (search: DomainSearch) => {
  if (nextView) return nextView;
  const now = tableState.shown;
  if (now && JSON.stringify(now.search) === JSON.stringify(search)) {
    return {
      ...copyView(now.view),
      sort: { ...tableState.displaySort },
      page: 1,
    };
  }
  return defaultView(view.value.tab, view.value.pageSize);
};
let parts: { overview: Estimate; table: Estimate } | null = null;
const searchCalls = ref({ calls: 0, rows: 0 });

const searching = usePaidAction({
  projectId,
  input: () =>
    draft.value ? { search: draft.value, view: searchView(draft.value) } : null,
  estimate: async (value: SearchInput | null) => {
    const { search, view: v } = value!;
    const [totalsQuote, tableQuote] = await Promise.all([
      quote("overview", search, v),
      quote(v.tab, search, v),
    ]);
    parts = { overview: totalsQuote, table: tableQuote };
    const sum = addQuotes(totalsQuote, tableQuote);
    searchCalls.value = {
      calls: [totalsQuote, tableQuote].filter((part) => !part.cached).length,
      rows: tableQuote.cached ? 0 : v.pageSize,
    };
    return sum;
  },
  run: async (value: SearchInput | null, consent) => {
    const { search, view: v } = value!;
    loading.value = true;
    try {
      const totalsAnswer = await post<DomainOverviewResult>(`${api}/overview`, {
        ...search,
        ...cap(consent, parts?.overview),
      });
      const rows = await post<Table>(`${api}/${v.tab}`, {
        ...tableBody(search, v),
        ...cap(consent, parts?.table),
      });
      return { search, view: v, overview: totalsAnswer, table: rows };
    } finally {
      loading.value = false;
    }
  },
  onDone: (result) => {
    nextView = null;
    show(result.search, result.view, result);
  },
  errorText,
});

/* Another page ("more"), top rows for chosen sort ("sortTop"), filter or tab. */
type Place = "filters" | "top" | "footer";
type PagingKind = "view" | "more" | "sortTop";
type PagingInput = SearchInput & { kind: PagingKind };
const pending = ref<{
  kind: PagingKind;
  view: DomainView;
  place: Place;
} | null>(null);
let tablePart: Estimate | null = null;

const paging = usePaidAction({
  projectId,
  input: (): PagingInput | null =>
    pending.value && tableState.shown
      ? {
          search: tableState.shown.search,
          view: pending.value.view,
          kind: pending.value.kind,
        }
      : null,
  estimate: async (value: PagingInput | null) => {
    tablePart = await quote(value!.view.tab, value!.search, value!.view);
    return tablePart;
  },
  run: async (value: PagingInput | null, consent) => {
    const { search, view: v, kind } = value!;
    return {
      kind,
      search,
      view: v,
      table: await post<Table>(`${api}/${v.tab}`, {
        ...tableBody(search, v),
        ...cap(consent, tablePart ?? undefined),
      }),
    };
  },
  onDone: (result) =>
    show(
      result.search,
      result.view,
      result,
      result.kind === "more" ? "more" : "replace",
    ),
  errorText,
});

const refuseSpend = () => {
  message.value = {
    tone: "info",
    text: t(lockedReasonKey("project.spend")),
  };
};

async function requestTable(
  next: DomainView,
  place: Place,
  kind: PagingKind = "view",
) {
  if (!tableState.shown || paging.phase === "running") return;
  /* Without the right to spend only what is stored can be read. */
  if (!can("project.spend")) {
    if (kind === "view") {
      await reopen(tableState.shown.search, next).catch(refuseSpend);
    } else {
      refuseSpend();
    }
    return;
  }
  searching.cancel();
  pending.value = { kind, view: next, place };
  /* The bar closes when its input changes; let that happen first. */
  await nextTick();
  await paging.open();
}

function applyFilters() {
  if (tooMany.value || !tableState.shown) return;
  const next: DomainView = {
    ...copyView(tableState.shown.view),
    sort: { ...tableState.displaySort },
    filters: copyView(draftView.value).filters,
    search: draftView.value.search.trim(),
    page: 1,
  };
  void requestTable(next, "filters", "view");
}

function sortBy(key: string) {
  const sort = tableState.displaySort;
  const dir: "asc" | "desc" =
    sort.key === key
      ? sort.dir === "desc"
        ? "asc"
        : "desc"
      : key === "rank"
        ? "asc"
        : "desc";
  if (pending.value?.kind === "sortTop") {
    paging.cancel();
    pending.value = null;
  }
  tableState.resort({ key, dir });
}

function loadTopForSort() {
  if (!tableState.shown || !tableState.canLoadTopForSort) return;
  const next: DomainView = {
    ...copyView(tableState.shown.view),
    sort: { ...tableState.displaySort },
    page: 1,
  };
  void requestTable(next, "top", "sortTop");
}

function loadMore() {
  if (!tableState.shown || !tableState.canLoadMore) return;
  const next: DomainView = {
    ...copyView(tableState.shown.view),
    page: tableState.lastPage + 1,
  };
  void requestTable(next, "footer", "more");
}

function switchTab(tab: DomainTab) {
  if (tab === view.value.tab || !tableState.shown) return;
  const next: DomainView = {
    ...copyView(tableState.shown.view),
    tab,
    sort: { key: "traffic", dir: "desc" },
    filters: noFilters(),
    search: "",
    page: 1,
  };
  void requestTable(next, "filters", "view");
}

const sortLabel = (sort: { key: string; dir: "asc" | "desc" }) => ({
  column: t(`research.domain.sort.columns.${sort.key}`),
  dir: sort.dir === "asc" ? "↑" : "↓",
});

const loadTopButtonLabel = computed(() => {
  const size = tableState.shown?.view.pageSize ?? view.value.pageSize;
  return t("research.domain.sort.loadTop", {
    size: formatNumber(size, locale.value),
    ...sortLabel(tableState.displaySort),
  });
});

const pagingTitle = computed(() => {
  const req = pending.value;
  if (!req) return "";
  if (req.kind === "sortTop") {
    return t("research.domain.confirm.sortTop", {
      size: formatNumber(req.view.pageSize, locale.value),
      ...sortLabel(req.view.sort),
    });
  }
  if (req.kind === "more") {
    return t("research.domain.confirm.more", {
      size: formatNumber(req.view.pageSize, locale.value),
    });
  }
  if (req.view.tab !== view.value.tab) {
    return t(`research.domain.confirm.${req.view.tab}`);
  }
  return t("research.domain.confirm.view");
});

const pagingSubtitle = computed(() => {
  if (pending.value?.kind !== "sortTop") return undefined;
  return t("research.domain.confirm.sortTopReplace", {
    loaded: formatNumber(tableState.rows.length, locale.value),
  });
});
const scopeText = (calls: number, rows: number) =>
  [
    t("research.shared.calls", { n: calls }, calls),
    rows ? t("research.shared.rows", { n: rows }, rows) : null,
  ]
    .filter(Boolean)
    .join(" · ");
const searchFacts = computed(() =>
  priceFacts(
    searching.estimate,
    scopeText(searchCalls.value.calls, searchCalls.value.rows),
  ),
);
const pagingFacts = computed(() =>
  priceFacts(
    paging.estimate,
    scopeText(1, pending.value?.view.pageSize ?? view.value.pageSize),
  ),
);

/* The button says whether opening costs something; asking is free. */
const preview = ref<"free" | "paid" | null>(null);
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let previewTicket = 0;
function refreshPreview() {
  clearTimeout(previewTimer);
  preview.value = null;
  const ticket = ++previewTicket;
  const search = draft.value;
  if (!search || !can("project.spend")) return;
  previewTimer = setTimeout(async () => {
    const v = searchView(search);
    try {
      const both = await Promise.all([
        quote("overview", search, v),
        quote(v.tab, search, v),
      ]);
      if (ticket === previewTicket) {
        preview.value = both.every(isFreeQuote) ? "free" : "paid";
      }
    } catch {
      /* The click asks again and says why. */
    }
  }, 500);
}
onBeforeUnmount(() => clearTimeout(previewTimer));

function submit() {
  touched.value = true;
  if (!draft.value) return;
  nextView = null;
  paging.cancel();
  void searching.open();
}

/** The stored answer of a search, free; throws when nothing is stored. */
async function reopen(search: DomainSearch, v: DomainView) {
  loading.value = true;
  try {
    const [totalsAnswer, rows] = await Promise.all([
      post<DomainOverviewResult>(`${api}/reopen`, {
        kind: "overview",
        ...search,
      }),
      post<Table>(`${api}/reopen`, {
        kind: v.tab,
        ...tableBody(search, v),
      }),
    ]);
    show(search, v, { overview: totalsAnswer, table: rows });
  } finally {
    loading.value = false;
  }
}

async function openEntry(entry: ResearchSearchSummary) {
  const params = entry.params as DomainSearchParams;
  searching.cancel();
  paging.cancel();
  input.value = params.target.host + params.target.path;
  pickedScope.value = params.target.scope;
  market.set(params.locationCode, params.languageCode);
  const next = viewFromParams(params.view);
  const search: DomainSearch = {
    target: input.value,
    scope: params.target.scope,
    locationCode: params.locationCode,
    languageCode: params.languageCode,
  };
  try {
    await reopen(search, next);
  } catch (error) {
    if (errorData(error).code !== "result_expired") {
      message.value = { tone: "bad", text: t("research.shared.openFailed") };
      return;
    }
    if (!can("project.spend")) return refuseSpend();
    nextView = next;
    await nextTick();
    await searching.open();
  }
}

const describeSearch = (entry: ResearchSearchSummary) => {
  const params = entry.params as DomainSearchParams;
  return {
    title: params.target.host + params.target.path,
    sub: `${t(`research.domain.scope.${params.target.scope}`)} · ${market.countryName(params.locationCode)}`,
  };
};

onMounted(async () => {
  watch(() => JSON.stringify(draft.value), refreshPreview, { immediate: true });
  if (!draft.value || typeof query.target !== "string") return;
  try {
    await reopen(draft.value, viewFromQuery(query));
  } catch {
    /* Nothing stored for this address: the button asks for the price. */
  }
});

/* "Erneut abrufen": past the cache time a new fetch costs again. */
const stale = computed(() =>
  Boolean(overview.value?.stale || tableState.loadedMeta?.stale),
);
const staleSince = computed(() =>
  overview.value?.stale
    ? overview.value.fetchedAt
    : tableState.loadedMeta?.fetchedAt,
);
/* The search on screen, not what the field holds meanwhile. */
async function refetch() {
  if (!tableState.shown) return;
  const { search, view: current } = tableState.shown;
  input.value = search.target;
  pickedScope.value = search.scope;
  market.set(search.locationCode, search.languageCode);
  nextView = { ...copyView(current), page: 1 };
  paging.cancel();
  await nextTick();
  await searching.open();
}

const asOf = computed(() => {
  const at = tableState.loadedMeta?.fetchedAt;
  if (!at) return null;
  return t("research.shared.asOf", {
    when: tableState.loadedMeta?.stale
      ? formatDay(at, locale.value)
      : relativeTime(at, locale.value, t),
  });
});

async function addCompetitor() {
  const target = overview.value;
  if (!target) return;
  message.value = null;
  try {
    const result = await post<{
      added: unknown[];
      skipped: { reason: string }[];
      limit: number;
    }>(`${projectApi}/research/competitors/add`, {
      domains: [target.target.host],
    });
    const reason = result.skipped[0]?.reason;
    if (result.added.length > 0 || reason === "already_tracked") {
      overview.value = { ...target, isCompetitor: true };
    } else if (reason) {
      message.value = {
        tone: "bad",
        text: t(`research.competitors.skipped.${reason}`, {
          limit: result.limit,
        }),
      };
    }
  } catch {
    message.value = { tone: "bad", text: t("research.shared.addFailed") };
  }
}

/* The selection bar. */
const toggle = (keyword: string) => {
  selected.value = selected.value.includes(keyword)
    ? selected.value.filter((k) => k !== keyword)
    : [...selected.value, keyword];
};
function toggleAll() {
  const pageKeywords = keywordRows.value.map((row) => row.keyword);
  const allOnPage =
    pageKeywords.length > 0 &&
    pageKeywords.every((k) => selected.value.includes(k));
  if (allOnPage) {
    const drop = new Set(pageKeywords);
    selected.value = selected.value.filter((k) => !drop.has(k));
  } else {
    selected.value = [...new Set([...selected.value, ...pageKeywords])];
  }
}

const saving = ref(false);
async function save() {
  const now = tableState.shown;
  if (!now || saving.value || selected.value.length === 0) return;
  saving.value = true;
  message.value = null;
  const keywords = [...selected.value];
  const { page: _page, ...from } = tableBody(now.search, now.view);
  try {
    const result = await post<{ created: number; updated: number }>(
      `${projectApi}/saved-keywords`,
      {
        from: { kind: "domain", ...from, pages: [...tableState.loadedPages] },
        keywords,
      },
    );
    tableState.markKeywordsSaved(keywords);
    selected.value = [];
    message.value = {
      tone: "info",
      text: t("research.shared.savedResult", {
        created: result.created,
        updated: result.updated,
      }),
    };
  } catch (error) {
    const { code, data } = errorData(error);
    message.value = {
      tone: "bad",
      text:
        code === "over_limit"
          ? t("research.shared.overLimit", { remaining: data.remaining })
          : t("research.shared.saveFailed"),
    };
  } finally {
    saving.value = false;
  }
}

/** The keywords the open tracking dialog is about. */
const tracking = ref<string[] | null>(null);
function track() {
  tracking.value = [...selected.value];
}

const exportRows = computed(() => tableState.rows.length);
const exportNote = computed(() => {
  const total = tableState.total;
  return exportRows.value < total
    ? t("research.shared.exportNote", {
        loaded: formatNumber(exportRows.value, locale.value),
        total: formatNumber(total, locale.value),
      })
    : null;
});
async function exportFile(format: "csv" | "tsv") {
  const now = tableState.shown!;
  const answer = tableState.lastAnswer!;
  const marketLabel = `${answer.market.locationName ?? answer.market.locationCode} (${answer.market.languageCode})`;
  const write = format === "csv" ? serializeCsv : serializeTsv;
  const header = (key: string) => t(key);
  const content =
    now.view.tab === "keywords"
      ? write(
          domainKeywordsTable.columns,
          (tableState.sortedRows as DomainKeywordRow[]).map(
            (row): DomainKeywordExportRow => ({ ...row, market: marketLabel }),
          ),
          header,
        )
      : write(
          domainPagesTable.columns,
          (tableState.sortedRows as DomainPageRow[]).map(
            (row): DomainPageExportRow => ({ ...row, market: marketLabel }),
          ),
          header,
        );
  return new Blob([content], {
    type:
      format === "csv"
        ? "text/csv; charset=utf-8"
        : "text/tab-separated-values; charset=utf-8",
  });
}

const limitReached = computed(
  () => searching.blocked && searching.blocked.kind !== "ownOrders",
);
const limitNotice = computed(() =>
  searching.blocked?.kind === "accountMonth"
    ? accountLimitText(searching.blocked, t, locale.value)
    : {
        title: t("research.shared.limit.title"),
        text: t("research.shared.limit.text"),
        help: false,
      },
);
const noData = computed(() => overview.value && !overview.value.hasData);
const searchButton = computed(() =>
  preview.value === "free"
    ? t("research.shared.openCached")
    : t("research.domain.submit"),
);
const tabs = computed(() =>
  (["keywords", "pages"] as const).map((tab) => ({
    tab,
    label: t(`research.domain.tabs.${tab}`),
    count:
      totals.value[tab] === undefined
        ? null
        : formatNumber(totals.value[tab], locale.value),
  })),
);
const number = (value: number | null | undefined) =>
  formatNumber(value, locale.value);
const TEXT_LINK =
  "cursor-pointer text-[13px] text-blue underline decoration-blue/40 underline-offset-[3px]";
const GHOST =
  "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md bg-raised px-[11px] text-[13px] font-medium text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50";
</script>

<template>
  <div class="flex flex-col gap-5 px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="t('research.domain.title')" />

    <ResearchStatePanel
      v-if="!history.providerConfigured.value"
      :title="t('research.shared.notConfigured.title')"
      :text="t('research.shared.notConfigured.text')"
    >
      <RhButton :to="localePath('/admin/dataforseo')">
        {{ t("research.shared.notConfigured.action") }}
      </RhButton>
    </ResearchStatePanel>

    <template v-else>
      <RhCard>
        <form class="flex flex-col gap-3" novalidate @submit.prevent="submit">
          <!-- A disabled default button keeps Enter from submitting. -->
          <AppCapabilityGate capability="project.spend">
            <template #locked
              ><button type="submit" disabled hidden
            /></template>
          </AppCapabilityGate>
          <div class="flex flex-wrap items-center gap-2.5">
            <label class="relative min-w-0 flex-1 basis-64">
              <span class="sr-only">{{ t("research.domain.target") }}</span>
              <Icon
                name="lucide:globe"
                class="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-fg-3"
                aria-hidden="true"
              />
              <input
                v-model="input"
                type="text"
                autocapitalize="off"
                autocomplete="off"
                spellcheck="false"
                :placeholder="t('research.domain.target')"
                :aria-invalid="inputError ? true : undefined"
                class="h-10 w-full rounded-md border bg-field pr-3 pl-9 text-sm text-fg placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring/50"
                :class="inputError ? 'border-red' : 'border-line'"
                data-target-input
                @blur="touched = true"
              />
            </label>
            <div
              class="max-sm:w-full max-sm:[&>div]:flex max-sm:[&>div]:w-full max-sm:[&>div]:flex-wrap max-sm:[&>div>button]:flex-auto max-sm:[&>div>button]:px-2"
            >
              <RhSegmented
                :model-value="scope"
                :label="t('research.domain.scopeLabel')"
                :options="
                  RESEARCH_SCOPES.slice()
                    .reverse()
                    .map((value) => ({
                      value,
                      label: t(`research.domain.scope.${value}`),
                    }))
                "
                @update:model-value="pickedScope = $event as ResearchScope"
              />
            </div>
            <ResearchMarketSelect
              v-model:open="marketOpen"
              :location-code="market.locationCode.value"
              :language-code="market.languageCode.value"
              :label="market.label.value"
              class="max-sm:w-full max-sm:justify-between"
              @update:location-code="market.locationCode.value = $event"
              @update:language-code="market.languageCode.value = $event"
            />
            <AppCapabilityGate capability="project.spend" :label="searchButton"
              ><button
                type="submit"
                class="inline-flex h-[34px] cursor-pointer items-center justify-center rounded-md bg-fg px-3.5 text-sm font-medium whitespace-nowrap text-on-fg hover:bg-fg/90 disabled:cursor-default disabled:opacity-50 max-sm:w-full"
                :disabled="
                  !input.trim() ||
                  (touched && !parsed.ok) ||
                  searching.phase === 'running'
                "
                data-search-submit
              >
                {{ searchButton }}
              </button></AppCapabilityGate
            >
          </div>
          <p v-if="inputError" role="alert" class="text-[13px] text-red">
            {{ inputError }}
          </p>
          <div class="flex flex-wrap items-center gap-2.5">
            <p v-if="parsed.ok" class="text-[13.5px] text-fg-2" data-preview>
              {{ t("research.domain.searching") }}
              <b class="font-medium text-fg">{{ parsed.target.display }}</b>
              {{ t(`research.domain.covers.${parsed.target.scope}`) }}
            </p>
            <div class="ml-auto flex flex-wrap items-center gap-2">
              <ResearchRecentSearches
                :searches="history.searches.value"
                :describe="describeSearch"
                @open="openEntry"
                @remove="history.remove"
              />
              <template v-if="overview && !overview.isOwnDomain">
                <NuxtLink
                  v-if="overview.isCompetitor"
                  :to="link('/serp-tracking/competitors')"
                  :class="TEXT_LINK"
                >
                  {{ t("research.shared.alreadyCompetitor") }}
                </NuxtLink>
                <AppCapabilityGate
                  v-else
                  capability="project.write"
                  :label="t('research.domain.addCompetitor')"
                  ><button
                    type="button"
                    :class="GHOST"
                    data-add-competitor
                    @click="addCompetitor"
                  >
                    <span class="max-sm:hidden">{{
                      t("research.domain.addCompetitor")
                    }}</span>
                    <span class="sm:hidden">{{
                      t("research.domain.addCompetitorShort")
                    }}</span>
                  </button></AppCapabilityGate
                >
              </template>
            </div>
          </div>
          <AppPaidActionConfirm
            :action="searching"
            :title="t('research.domain.confirm.search')"
            :verb="t('research.shared.verbFetch')"
            :facts="searchFacts"
            :up-to="false"
          />
        </form>
      </RhCard>

      <ResearchNotice
        v-if="limitReached"
        tone="bad"
        :title="limitNotice.title"
        :text="limitNotice.text"
      >
        <AppAiVisibilityLimitHelp v-if="limitNotice.help" />
        <NuxtLink :to="link('/settings/costs')" :class="TEXT_LINK">
          {{ t("research.shared.limit.action") }}
        </NuxtLink>
      </ResearchNotice>
      <ResearchNotice
        v-if="message"
        :tone="message.tone"
        :text="message.text"
        data-message
      />

      <ResearchTableSkeleton v-if="loading" />

      <ResearchStatePanel
        v-else-if="!overview"
        icon="lucide:globe"
        :title="t('research.domain.empty.title')"
        :text="t('research.domain.empty.text')"
      />

      <template v-else>
        <ResearchNotice
          v-if="overview.isOwnDomain"
          :text="t('research.domain.ownDomain')"
        >
          <NuxtLink :to="link('/search-console')" :class="TEXT_LINK">
            {{ t("research.domain.toSearchConsole") }}
          </NuxtLink>
        </ResearchNotice>
        <ResearchNotice
          v-if="stale"
          tone="warn"
          :text="
            t('research.shared.storedFrom', {
              date: formatDay(staleSince!, locale),
            })
          "
        >
          <AppCapabilityGate
            capability="project.spend"
            :label="t('research.shared.refetch')"
            ><button type="button" :class="GHOST" data-refetch @click="refetch">
              {{ t("research.shared.refetch") }}
            </button></AppCapabilityGate
          >
        </ResearchNotice>

        <ResearchStatePanel
          v-if="noData"
          icon="lucide:search"
          :text="
            t('research.domain.noData', {
              target: overview.target.host,
              market: market.countryName(overview.market.locationCode),
            })
          "
        >
          <button type="button" :class="GHOST" @click="marketOpen = true">
            {{ t("research.domain.changeMarket") }}
          </button>
        </ResearchStatePanel>

        <template v-else>
          <RhCard>
            <dl class="grid grid-cols-2 divide-x divide-line">
              <div class="pr-4">
                <dt class="text-[13.5px] text-fg-2">
                  <span class="max-sm:hidden">{{
                    t("research.domain.traffic")
                  }}</span>
                  <span class="sm:hidden">{{
                    t("research.domain.trafficMobile")
                  }}</span>
                </dt>
                <dd class="mt-1 text-[22px] font-medium text-fg">
                  {{ number(overview.estimatedTraffic) }}
                  <small
                    v-if="overview.estimatedTraffic !== null"
                    class="text-sm font-normal text-fg-2"
                    >{{ t("research.domain.perMonth") }}</small
                  >
                </dd>
              </div>
              <div class="pl-5">
                <dt class="text-[13.5px] text-fg-2">
                  <span class="max-sm:hidden">{{
                    t("research.domain.keywordCount")
                  }}</span>
                  <span class="sm:hidden">{{
                    t("research.domain.keywordCountMobile")
                  }}</span>
                </dt>
                <dd class="mt-1 text-[22px] font-medium text-fg">
                  {{ number(overview.organicKeywords) }}
                </dd>
              </div>
            </dl>
            <p
              v-if="overview.target.scope !== 'subdomains'"
              class="mt-3.5 border-t border-line-soft pt-3 text-[13.5px] text-fg-2"
            >
              {{ t("research.domain.wholeDomain") }}
            </p>
          </RhCard>

          <div
            class="flex gap-6 border-b border-line"
            role="tablist"
            :aria-label="t('research.domain.tabsLabel')"
          >
            <button
              v-for="item in tabs"
              :key="item.tab"
              type="button"
              role="tab"
              :aria-selected="view.tab === item.tab"
              class="-mb-px cursor-pointer border-b-2 pb-2.5 text-[15px]"
              :class="
                view.tab === item.tab
                  ? 'border-fg text-fg'
                  : 'border-transparent text-fg-2 hover:text-fg'
              "
              :data-tab="item.tab"
              @click="switchTab(item.tab)"
            >
              {{ item.label }}
              <span v-if="item.count" class="text-[13px] text-fg-3">{{
                item.count
              }}</span>
            </button>
          </div>

          <form
            class="flex flex-wrap items-center gap-2"
            @submit.prevent="applyFilters"
          >
            <RhSearchField
              v-model="draftView.search"
              :label="
                view.tab === 'keywords'
                  ? t('research.shared.keywordContains')
                  : t('research.domain.filters.url')
              "
              class="max-sm:basis-full"
            />
            <button
              type="button"
              class="sm:hidden"
              :class="GHOST"
              :aria-expanded="mobileFilters"
              @click="mobileFilters = !mobileFilters"
            >
              {{ t("research.domain.filterCount", { count: conditions }) }}
            </button>
            <div
              class="flex flex-wrap items-center gap-2 sm:contents"
              :class="mobileFilters ? '' : 'max-sm:hidden'"
            >
              <template v-if="view.tab === 'keywords'">
                <ResearchRangeFilter
                  v-model="draftView.filters.rank"
                  :label="t('research.shared.rank')"
                  @enter="applyFilters"
                />
                <ResearchRangeFilter
                  v-model="draftView.filters.volume"
                  :label="t('research.shared.volume')"
                  @enter="applyFilters"
                />
                <ResearchRangeFilter
                  v-model="draftView.filters.difficulty"
                  :label="t('research.shared.difficulty')"
                  @enter="applyFilters"
                />
                <ResearchRangeFilter
                  v-model="draftView.filters.traffic"
                  :label="t('research.shared.trafficShort')"
                  @enter="applyFilters"
                />
                <ResearchRangeFilter
                  v-model="draftView.filters.cpc"
                  :label="t('research.shared.cpc')"
                  :digits="2"
                  @enter="applyFilters"
                />
                <ResearchTermsFilter
                  v-model="draftView.filters.include"
                  :label="t('research.domain.filters.include')"
                  :empty-text="t('research.shared.noTerm')"
                  @enter="applyFilters"
                />
                <ResearchTermsFilter
                  v-model="draftView.filters.exclude"
                  :label="t('research.shared.exclude')"
                  :empty-text="t('research.shared.noTerm')"
                  @enter="applyFilters"
                />
              </template>
              <template v-else>
                <ResearchRangeFilter
                  v-model="draftView.filters.traffic"
                  :label="t('research.shared.trafficShort')"
                  @enter="applyFilters"
                />
                <ResearchRangeFilter
                  v-model="draftView.filters.keywordCount"
                  :label="t('research.shared.keywords')"
                  @enter="applyFilters"
                />
              </template>
            </div>
            <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
              <span
                v-if="tooMany"
                role="alert"
                class="rounded-full bg-red-bg px-3 py-1 text-[12.5px] text-red"
              >
                {{
                  t("research.domain.tooMany", {
                    count: conditions,
                    limit: LABS_MAX_FILTER_CONDITIONS,
                  })
                }}
              </span>
              <span v-else class="text-[13px] text-fg-3">
                {{
                  t("research.domain.conditions", {
                    count: conditions,
                    limit: LABS_MAX_FILTER_CONDITIONS,
                  })
                }}
              </span>
              <button
                type="submit"
                :class="GHOST"
                :disabled="tooMany"
                data-apply
              >
                {{ t("research.shared.apply") }}
              </button>
            </div>
          </form>
          <AppPaidActionConfirm
            v-if="pending?.place === 'filters' && paging.phase !== 'closed'"
            :action="paging"
            :title="pagingTitle"
            :subtitle="pagingSubtitle"
            :verb="t('research.shared.verbLoad')"
            :facts="pagingFacts"
            :up-to="false"
          />

          <div
            v-if="table"
            class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card"
          >
            <ResearchSelectionBar
              :count="selected.length"
              :saving="saving"
              @save="save"
              @track="track"
              @clear="selected = []"
            >
              <ResearchExportMenu
                :load="exportFile"
                :file-name="`${host}-${view.tab}`"
                :note="exportNote"
                :disabled="tableState.rows.length === 0"
              />
            </ResearchSelectionBar>
            <div
              v-if="tableState.partial"
              class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line-soft bg-card-2/50 px-3.5 py-2 text-[13px] text-fg-2"
              data-partial-sort-bar
            >
              <p data-partial-notice>
                {{
                  t("research.domain.sort.partial", {
                    loaded: number(tableState.rows.length),
                    total: number(tableState.total),
                  })
                }}
              </p>
              <AppCapabilityGate
                v-if="tableState.canLoadTopForSort"
                capability="project.spend"
                :label="loadTopButtonLabel"
              >
                <button
                  type="button"
                  class="cursor-pointer font-medium text-blue underline decoration-blue/40 underline-offset-[3px] disabled:cursor-default disabled:opacity-50"
                  :disabled="paging.phase === 'running' || !!paging.blocked"
                  data-load-top-for-sort
                  @click="loadTopForSort"
                >
                  {{ loadTopButtonLabel }}
                </button>
              </AppCapabilityGate>
            </div>
            <div
              v-if="pending?.place === 'top' && paging.phase !== 'closed'"
              class="border-b border-line-soft p-3"
            >
              <AppPaidActionConfirm
                :action="paging"
                :title="pagingTitle"
                :subtitle="pagingSubtitle"
                :verb="t('research.shared.verbLoad')"
                :facts="pagingFacts"
                :up-to="false"
              />
            </div>

            <p
              v-if="tableState.rows.length === 0"
              class="px-3.5 py-6 text-sm text-fg-2"
              data-no-rows
            >
              {{ t("research.shared.noMatch") }}
            </p>
            <ResearchDomainKeywords
              v-else-if="view.tab === 'keywords'"
              :rows="keywordRows"
              :sort="tableState.displaySort as never"
              :selected="selected"
              :host="host"
              @sort="sortBy"
              @toggle="toggle"
              @toggle-all="toggleAll"
            />
            <ResearchDomainPages
              v-else
              :rows="pageRows"
              :sort="tableState.displaySort as never"
              :host="host"
              @sort="sortBy"
            />

            <ResearchDomainTableFooter
              :page="tableState.displayPage"
              :page-size="tableState.displayPageSize"
              :pages="tableState.displayPages"
              :rows="tableState.visibleRows.length"
              :total="tableState.total"
              :loaded="tableState.rows.length"
              :more-size="tableState.moreSize"
              :note="asOf"
              :disabled="paging.phase === 'running' || !!paging.blocked"
              @page="tableState.setPage($event)"
              @page-size="tableState.setPageSize($event)"
              @more="loadMore"
            />
            <div
              v-if="pending?.place === 'footer' && paging.phase !== 'closed'"
              class="px-3 pb-3"
            >
              <AppPaidActionConfirm
                :action="paging"
                :title="pagingTitle"
                :subtitle="pagingSubtitle"
                :verb="t('research.shared.verbLoad')"
                :facts="pagingFacts"
                :up-to="false"
              />
            </div>
          </div>
        </template>
      </template>

      <AppResearchTrackDialog
        v-if="tracking"
        :open="true"
        :project-id="projectId"
        :keywords="tracking"
        :location-code="shown?.search.locationCode ?? null"
        :language-code="shown?.search.languageCode ?? null"
        :subtitle="
          t(
            'research.keywords.track.fromResearch',
            { count: tracking.length },
            tracking.length,
          )
        "
        @update:open="tracking = null"
        @tracked="selected = []"
      />
    </template>
  </div>
</template>
