<script setup lang="ts">
/* Keyword gap (RANKH-53): what competitors rank for and the project does not.
   The lists are bought once; tabs, filters and sort work on them for free. */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";

import { usePaidAction, type CostConsent } from "~/composables/usePaidAction";
import { usePriceFacts } from "~/composables/usePriceFacts";
import { useResearchHistory } from "~/composables/useResearchHistory";
import { useResearchMarket } from "~/composables/useResearchMarket";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { lockedReasonKey } from "~/utils/locked-reason";
import { displayDomain } from "~/utils/prototype-format";
import {
  errorData,
  formatDay,
  formatNumber,
  isFreeQuote,
  type Range,
} from "~/utils/research-ui";
import {
  comparableHost,
  isWithinDomain,
  parseDomainInput,
} from "~~/shared/utils/competitor-research";
import { filterRows, sortRows } from "~~/shared/exports/keyword-gap";
import { countGapRows } from "~~/shared/utils/keyword-gap";
import {
  GAP_MAX_BRAND_TERMS,
  GAP_MAX_COMPETITORS,
  GAP_ROWS_PER_DOMAIN,
  GAP_SORT_KEYS,
  GAP_VIEWS,
  type GapEstimate,
  type GapFilter,
  type GapOpened,
  type GapResult,
  type GapRowsPerDomain,
  type GapSortKey,
  type GapView,
  type GapViewState,
} from "~~/shared/types/competitor-research";
import type { ResearchSearchSummary } from "~~/shared/types/research-history";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "research.gap.title",
});

type Request = {
  competitors: string[];
  locationCode: number;
  languageCode: string;
  rowsPerDomain: GapRowsPerDomain;
};
type StoredParams = Request & { ownHost: string; view?: GapViewState };

const PAGE_SIZES = [50, 100, 200];

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t, locale } = useI18n();

const projectId = String(route.params.project);
const projectApi = `/api/projects/${encodeURIComponent(projectId)}`;
const api = `${projectApi}/research/keyword-gap`;
const link = (path: string) => localePath(`/project/${projectId}${path}`);
const post = <T,>(url: string, body: unknown) =>
  $fetch<T>(url, { method: "POST", body: body as Record<string, unknown> });
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const history = useResearchHistory(projectId, "keyword_gap");
const market = useResearchMarket(projectId);
const marketOpen = ref(false);
const { can } = useProjectCapabilities();
const priceFacts = usePriceFacts();

const { data: projects } = useAsyncData(`research-projects`, () =>
  $fetch<{ projects: { id: string; domain: string }[] }>("/api/projects", {
    headers,
  }),
);
const ownHost = computed(() => {
  const domain = projects.value?.projects.find(
    (p) => p.id === projectId,
  )?.domain;
  return domain ? comparableHost(displayDomain(domain)) : "";
});
const { data: board } = useAsyncData(
  `research-competitor-board:${projectId}`,
  () =>
    $fetch<{ competitors: { domain: string }[] }>(`${projectApi}/competitors`, {
      headers,
    }),
);

/* The query card. */
const preselected =
  typeof route.query.competitor === "string"
    ? parseDomainInput(route.query.competitor)
    : null;
const competitors = ref<string[]>(preselected?.ok ? [preselected.host] : []);
const rowsPerDomain = ref<GapRowsPerDomain>(1000);
const adding = ref(false);
const typed = ref("");
const addError = ref<string | null>(null);

const suggestions = computed(() =>
  (board.value?.competitors ?? [])
    .map((c) => comparableHost(c.domain))
    .filter((host) => !competitors.value.includes(host)),
);

function addCompetitor(input: string) {
  const parsed = parseDomainInput(input);
  if (!parsed.ok) {
    addError.value = t("research.gap.errors.invalid");
    return;
  }
  if (ownHost.value && isWithinDomain(parsed.host, ownHost.value)) {
    addError.value = t("research.gap.errors.own");
    return;
  }
  addError.value = null;
  typed.value = "";
  if (
    competitors.value.length < GAP_MAX_COMPETITORS &&
    !competitors.value.includes(parsed.host)
  ) {
    competitors.value = [...competitors.value, parsed.host];
  }
  adding.value = false;
}
const removeCompetitor = (host: string) => {
  competitors.value = competitors.value.filter((c) => c !== host);
};

const request = computed<Request | null>(() =>
  competitors.value.length
    ? {
        competitors: competitors.value,
        locationCode: market.locationCode.value,
        languageCode: market.languageCode.value,
        rowsPerDomain: rowsPerDomain.value,
      }
    : null,
);

/* The result and how it is looked at. */
const result = ref<GapResult | null>(null);
const shown = ref<Request | null>(null);
/** The price of fetching a stored result again, when a part has expired. */
const loading = ref(false);
const message = ref<{ tone: "info" | "bad"; text: string } | null>(null);

const tab = ref<GapView>("missing");
const sort = ref<{ key: GapSortKey; dir: "asc" | "desc" }>({
  key: "volume",
  dir: "desc",
});
const search = ref("");
const volume = ref<Range>();
const difficulty = ref<Range>();
const rankRange = ref<Range>();
const brandTerms = ref<string[]>([]);
const hideUncertain = ref(false);
const page = ref(1);
const pageSize = ref(50);
const selected = ref<string[]>([]);

const filter = computed<GapFilter>(() => ({
  ...(search.value.trim() && { q: search.value.trim() }),
  ...(volume.value && { volume: volume.value }),
  ...(difficulty.value && { difficulty: difficulty.value }),
  ...(rankRange.value && { bestCompetitorRank: rankRange.value }),
  ...(brandTerms.value.length && {
    brandTerms: brandTerms.value.slice(0, GAP_MAX_BRAND_TERMS),
  }),
  ...(hideUncertain.value && { hideUncertain: true }),
}));
const viewState = (): GapViewState => ({
  tab: tab.value,
  sort: sort.value.key,
  direction: sort.value.dir,
  filter: filter.value,
});

function applyView(view: GapViewState | null, suggested: string[]) {
  tab.value = view?.tab ?? "missing";
  sort.value = {
    key: view?.sort ?? "volume",
    dir: view?.direction ?? "desc",
  };
  const stored = view?.filter;
  search.value = stored?.q ?? "";
  volume.value = stored?.volume;
  difficulty.value = stored?.difficulty;
  rankRange.value = stored?.bestCompetitorRank;
  brandTerms.value = stored ? (stored.brandTerms ?? []) : suggested;
  hideUncertain.value = stored?.hideUncertain ?? false;
}

const competitorsOf = (answer: GapResult) =>
  answer.domains.filter((d) => d.role === "competitor").map((d) => d.domain);

function show(answer: GapResult) {
  const sameList =
    result.value &&
    JSON.stringify(competitorsOf(result.value)) ===
      JSON.stringify(competitorsOf(answer));
  result.value = answer;
  shown.value = {
    competitors: competitorsOf(answer),
    locationCode: answer.market.locationCode,
    languageCode: answer.market.languageCode,
    rowsPerDomain: answer.rowsPerDomain,
  };
  if (!sameList) applyView(answer.view, answer.suggestedBrandTerms);
  page.value = 1;
  selected.value = [];
  message.value = null;
  if (answer.searchCuid) {
    void router.replace({ query: { search: answer.searchCuid } });
  }
  void history.refresh();
}

function errorText(error: unknown) {
  const { code } = errorData(error);
  const known: Record<string, string> = {
    market_not_covered: "research.shared.marketRefused",
    own_domain_as_competitor: "research.gap.errors.own",
    invalid_competitor: "research.gap.errors.invalid",
    too_many_competitors: "research.gap.errors.tooMany",
    own_domain_invalid: "research.gap.errors.ownInvalid",
  };
  return code && known[code]
    ? t(known[code], { max: GAP_MAX_COMPETITORS })
    : undefined;
}

/* Two buttons buy lists: the search, and the longer lists of the banner. */
const domainLines = ref<{ label: string; value: string }[]>([]);
function gapAction(input: () => Request | null) {
  return usePaidAction({
    projectId,
    input,
    estimate: async (value: Request | null) => {
      const quote = await post<GapEstimate>(`${api}/estimate`, value);
      domainLines.value = quote.domains.map((d) => ({
        label: d.domain,
        value: t("research.gap.blocks", {
          blocks: d.blocks,
          cached: d.cachedBlocks,
        }),
      }));
      return quote;
    },
    run: async (value: Request | null, consent: CostConsent) => {
      loading.value = !result.value;
      try {
        /* The view belongs to these lists; a search of other domains starts
           fresh, with its own brand suggestions. */
        const sameList =
          result.value &&
          competitorsOf(result.value).join() === value!.competitors.join();
        return await post<GapResult>(api, {
          ...value,
          ...(sameList && { view: viewState() }),
          ...consent,
        });
      } finally {
        loading.value = false;
      }
    },
    onDone: show,
    errorText,
  });
}
const searching = gapAction(() => request.value);
const deepening = gapAction(() =>
  shown.value ? { ...shown.value, rowsPerDomain: 3000 } : null,
);

const factsOf = (units: number | undefined) =>
  t("research.shared.calls", { n: units ?? 0 }, units ?? 0);
const searchFacts = computed(() =>
  priceFacts(searching.estimate, factsOf(searching.estimate?.units)),
);
const deepenFacts = computed(() =>
  priceFacts(deepening.estimate, factsOf(deepening.estimate?.units)),
);

function submit() {
  if (!request.value) return;
  deepening.cancel();
  void searching.open();
}
function deepen() {
  searching.cancel();
  void deepening.open();
}

/* "Erneut abrufen": the same lists again; cached blocks stay free. */
async function refetch() {
  if (!shown.value) return;
  competitors.value = shown.value.competitors;
  rowsPerDomain.value = shown.value.rowsPerDomain;
  market.set(shown.value.locationCode, shown.value.languageCode);
  await nextTick();
  submit();
}

/* The button says whether opening costs something; asking is free. */
const preview = ref<"free" | "paid" | null>(null);
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let previewTicket = 0;
function refreshPreview() {
  clearTimeout(previewTimer);
  preview.value = null;
  const ticket = ++previewTicket;
  const input = request.value;
  if (!input || !can("project.spend")) return;
  previewTimer = setTimeout(async () => {
    try {
      const quote = await post<GapEstimate>(`${api}/estimate`, input);
      if (ticket === previewTicket) {
        preview.value = isFreeQuote(quote) ? "free" : "paid";
      }
    } catch {
      /* The click asks again and says why. */
    }
  }, 500);
}
onBeforeUnmount(() => clearTimeout(previewTimer));

function fillForm(params: StoredParams) {
  competitors.value = [...params.competitors];
  rowsPerDomain.value = params.rowsPerDomain;
  market.set(params.locationCode, params.languageCode);
}

async function openSearch(cuid: string, params?: StoredParams) {
  searching.cancel();
  deepening.cancel();
  message.value = null;
  if (params) fillForm(params);
  loading.value = true;
  let opened: GapOpened;
  try {
    opened = await $fetch<GapOpened>(
      `${api}/searches/${encodeURIComponent(cuid)}`,
    );
  } catch {
    message.value = { tone: "bad", text: t("research.shared.openFailed") };
    return;
  } finally {
    loading.value = false;
  }
  if (!opened.expired) {
    result.value = null;
    show(opened.result);
    return;
  }
  if (!can("project.spend")) {
    message.value = {
      tone: "info",
      text: t(lockedReasonKey("project.spend")),
    };
    return;
  }
  await nextTick();
  await searching.open();
}

const openEntry = (entry: ResearchSearchSummary) =>
  openSearch(entry.cuid, entry.params as StoredParams);
const describeSearch = (entry: ResearchSearchSummary) => {
  const params = entry.params as StoredParams;
  return {
    title: t("research.gap.entry", {
      own: params.ownHost,
      others: params.competitors.join(", "),
    }),
    sub: market.countryName(params.locationCode),
  };
};

onMounted(async () => {
  watch(() => JSON.stringify(request.value), refreshPreview, {
    immediate: true,
  });
  const cuid = route.query.search;
  if (typeof cuid !== "string") return;
  await history.refresh();
  const entry = history.searches.value.find((s) => s.cuid === cuid);
  if (entry) await openEntry(entry);
});

/* Everything below works on the loaded rows. */
const allRows = computed(() => result.value?.rows ?? []);
const filtered = computed(() => filterRows(allRows.value, filter.value));
const counts = computed(() => countGapRows(filtered.value).counts);
const sorted = computed(() =>
  sortRows(
    filterRows(allRows.value, filter.value, tab.value),
    sort.value.key,
    sort.value.dir,
  ),
);
const pageRows = computed(() =>
  sorted.value.slice(
    (page.value - 1) * pageSize.value,
    page.value * pageSize.value,
  ),
);
const uncertain = computed(() => allRows.value.some((row) => !row.certain));
watch([tab, sort, filter, pageSize], () => {
  page.value = 1;
  selected.value = [];
});
watch(page, () => {
  selected.value = [];
});

function sortBy(key: GapSortKey) {
  const dir: "asc" | "desc" =
    sort.value.key === key
      ? sort.value.dir === "desc"
        ? "asc"
        : "desc"
      : key === "volume"
        ? "desc"
        : "asc";
  sort.value = { key, dir };
}
const sortOptions = computed(() =>
  GAP_SORT_KEYS.flatMap((key) => {
    const natural = key === "volume" ? "desc" : "asc";
    const chosen = sort.value.key === key ? sort.value.dir : natural;
    return [
      {
        value: `${key}:${chosen}`,
        label: `${t(`research.gap.sort.${key}`)} ${chosen === "asc" ? "↑" : "↓"}`,
      },
    ];
  }),
);
function pickSort(value: string) {
  const [key, dir] = value.split(":") as [GapSortKey, "asc" | "desc"];
  sort.value = { key, dir };
}

const toggle = (keyword: string) => {
  selected.value = selected.value.includes(keyword)
    ? selected.value.filter((k) => k !== keyword)
    : [...selected.value, keyword];
};
function toggleAll() {
  const all = pageRows.value.map((row) => row.keyword);
  selected.value = all.every((k) => selected.value.includes(k)) ? [] : all;
}

const saving = ref(false);
async function save() {
  const cuid = result.value?.searchCuid;
  if (!cuid || saving.value || selected.value.length === 0) return;
  saving.value = true;
  message.value = null;
  const keywords = [...selected.value];
  try {
    const answer = await post<{ created: number; updated: number }>(
      `${projectApi}/saved-keywords`,
      { from: { kind: "competitor", searchCuid: cuid }, keywords },
    );
    const current = result.value!;
    result.value = {
      ...current,
      rows: current.rows.map((row) =>
        keywords.includes(row.keyword) ? { ...row, saved: true } : row,
      ),
    };
    selected.value = [];
    message.value = {
      tone: "info",
      text: t("research.shared.savedResult", {
        created: answer.created,
        updated: answer.updated,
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

const exportFile = (format: "csv" | "tsv") =>
  $fetch<Blob>(`${api}/export`, {
    method: "POST",
    body: {
      searchCuid: result.value!.searchCuid,
      format,
      locale: locale.value === "de" ? "de" : "en",
      view: tab.value,
      filter: filter.value,
      sort: sort.value.key,
      direction: sort.value.dir,
      ...(selected.value.length && { keywords: selected.value }),
    },
    responseType: "blob",
  });

/* What the loaded lists cannot say. */
const number = (value: number) => formatNumber(value, locale.value);
const truncated = computed(() =>
  (result.value?.domains ?? []).filter((d) => d.truncated),
);
const canDeepen = computed(
  () => result.value?.rowsPerDomain === 1000 && truncated.value.length > 0,
);
const truncatedText = computed(() => {
  const answer = result.value;
  if (!answer || truncated.value.length === 0) return null;
  const own = truncated.value.some((d) => d.role === "own");
  return [
    t("research.gap.perDomain", { rows: number(answer.rowsPerDomain) }),
    own ? t("research.gap.ownTruncated") : null,
  ]
    .filter(Boolean)
    .join(" ");
});
const incompleteText = computed(() => {
  const answer = result.value;
  if (!answer || answer.complete) return null;
  const names = answer.missing.map((m) => m.domain).join(", ");
  return [
    names
      ? t("research.gap.missingDomains", { domains: names })
      : t("research.gap.mixedFetches"),
    answer.undecided
      ? t("research.gap.undecided", { count: number(answer.undecided) })
      : null,
  ]
    .filter(Boolean)
    .join(" ");
});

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
const submitLabel = computed(() =>
  preview.value === "free"
    ? t("research.shared.openCached")
    : t("research.gap.submit"),
);
const CHIP =
  "inline-flex h-[34px] max-w-full items-center gap-2 rounded-full bg-raised px-3.5 text-[13.5px] text-fg";
const GHOST =
  "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md bg-raised px-[11px] text-[13px] font-medium text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50";
const TEXT_LINK =
  "cursor-pointer text-[13px] text-blue underline decoration-blue/40 underline-offset-[3px]";
</script>

<template>
  <div class="flex flex-col gap-5 px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="t('research.gap.title')" />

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
        <form class="flex flex-col gap-4" @submit.prevent="submit">
          <div class="flex flex-wrap items-center gap-2.5">
            <span v-if="ownHost" :class="CHIP" data-own-chip>
              <span class="truncate">{{ ownHost }}</span>
              <span class="text-fg-3">{{ t("research.shared.you") }}</span>
            </span>
            <span class="text-[13.5px] text-fg-3">{{
              t("research.gap.versus")
            }}</span>
            <span
              v-for="host in competitors"
              :key="host"
              :class="CHIP"
              data-competitor-chip
            >
              <span class="truncate">{{ host }}</span>
              <button
                type="button"
                class="cursor-pointer text-fg-3 hover:text-fg"
                :aria-label="t('research.shared.removeEntry', { name: host })"
                @click="removeCompetitor(host)"
              >
                <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
              </button>
            </span>
            <Popover
              v-if="competitors.length < GAP_MAX_COMPETITORS"
              v-model:open="adding"
            >
              <PopoverTrigger as-child>
                <button type="button" :class="GHOST" data-add-trigger>
                  <Icon
                    name="lucide:plus"
                    class="size-3.5"
                    aria-hidden="true"
                  />
                  {{ t("research.gap.addCompetitor") }}
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" class="w-72 p-3">
                <ul
                  v-if="suggestions.length"
                  class="mb-2 max-h-48 overflow-y-auto"
                >
                  <li v-for="host in suggestions" :key="host">
                    <button
                      type="button"
                      class="w-full cursor-pointer truncate rounded-md px-2 py-1.5 text-left text-sm text-fg hover:bg-raised"
                      data-suggestion
                      @click="addCompetitor(host)"
                    >
                      {{ host }}
                    </button>
                  </li>
                </ul>
                <div class="flex gap-2">
                  <input
                    v-model="typed"
                    type="text"
                    autocapitalize="off"
                    spellcheck="false"
                    :aria-label="t('research.gap.domain')"
                    :placeholder="t('research.gap.domain')"
                    class="h-[34px] min-w-0 flex-1 rounded-md border border-line bg-field px-2.5 text-sm text-fg placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring/50"
                    data-domain-input
                    @keydown.enter.prevent="addCompetitor(typed)"
                  />
                  <button
                    type="button"
                    :class="GHOST"
                    @click="addCompetitor(typed)"
                  >
                    {{ t("research.gap.add") }}
                  </button>
                </div>
                <p
                  v-if="addError"
                  role="alert"
                  class="mt-2 text-[13px] text-red"
                >
                  {{ addError }}
                </p>
              </PopoverContent>
            </Popover>
            <div class="ml-auto flex flex-wrap items-center gap-2 max-sm:ml-0">
              <ResearchMarketSelect
                v-model:open="marketOpen"
                :location-code="market.locationCode.value"
                :language-code="market.languageCode.value"
                :label="market.label.value"
                @update:location-code="market.locationCode.value = $event"
                @update:language-code="market.languageCode.value = $event"
              />
              <AppFilterSelect
                :model-value="String(rowsPerDomain)"
                :label="t('research.gap.rowsPerDomain')"
                :options="
                  GAP_ROWS_PER_DOMAIN.map((n) => ({
                    value: String(n),
                    label: number(n),
                  }))
                "
                @update:model-value="
                  rowsPerDomain = Number($event) as GapRowsPerDomain
                "
              />
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p
              v-if="result"
              class="flex flex-wrap gap-x-4 gap-y-1 text-[13.5px] text-fg-2"
              data-loaded
            >
              <span>{{ t("research.gap.loaded") }}</span>
              <span v-for="domain in result.domains" :key="domain.domain">
                <b class="font-medium text-fg">{{ domain.domain }}</b>
                {{
                  domain.status === "failed" || domain.status === "not_loaded"
                    ? t("research.gap.notLoaded")
                    : domain.totalRows === null
                      ? number(domain.loadedRows)
                      : t("research.gap.of", {
                          loaded: number(domain.loadedRows),
                          total: number(domain.totalRows),
                        })
                }}
              </span>
            </p>
            <div
              class="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full"
            >
              <ResearchRecentSearches
                :searches="history.searches.value"
                :describe="describeSearch"
                @open="openEntry"
                @remove="history.remove"
              />
              <AppCapabilityGate capability="project.spend" :label="submitLabel"
                ><button
                  type="submit"
                  class="inline-flex h-[34px] cursor-pointer items-center justify-center rounded-md bg-fg px-3.5 text-sm font-medium whitespace-nowrap text-on-fg hover:bg-fg/90 disabled:cursor-default disabled:opacity-50 max-sm:w-full"
                  :disabled="!request || searching.phase === 'running'"
                  data-search-submit
                >
                  {{ submitLabel }}
                </button></AppCapabilityGate
              >
            </div>
          </div>
          <AppPaidActionConfirm
            :action="searching"
            :title="t('research.gap.submit')"
            :verb="t('research.shared.verbLoad')"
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
        v-else-if="!result"
        icon="lucide:globe"
        :title="t('research.shared.emptyTitle')"
        :text="t('research.gap.empty')"
      />

      <template v-else>
        <ResearchNotice
          v-if="!result.gscConnected"
          tone="warn"
          :title="t('research.gap.noSearchConsole')"
        >
          <NuxtLink :to="link('/settings/search-console')" :class="TEXT_LINK">
            {{ t("research.gap.connectSearchConsole") }}
          </NuxtLink>
        </ResearchNotice>
        <ResearchNotice
          v-if="incompleteText"
          tone="warn"
          :text="incompleteText"
          data-incomplete
        >
          <AppCapabilityGate
            capability="project.spend"
            :label="t('research.shared.refetch')"
            ><button type="button" :class="GHOST" data-refetch @click="refetch">
              {{ t("research.shared.refetch") }}
            </button></AppCapabilityGate
          >
        </ResearchNotice>
        <ResearchNotice
          v-else-if="result.stale && result.fetchedAt"
          tone="warn"
          :text="
            t('research.shared.storedFrom', {
              date: formatDay(result.fetchedAt, locale),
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
        <ResearchNotice
          v-if="truncatedText"
          tone="warn"
          :text="truncatedText"
          data-truncated
        >
          <AppCapabilityGate
            v-if="canDeepen"
            capability="project.spend"
            :label="t('research.gap.deepen')"
            ><button type="button" :class="GHOST" data-deepen @click="deepen">
              {{ t("research.gap.deepen") }}
            </button></AppCapabilityGate
          >
        </ResearchNotice>
        <AppPaidActionConfirm
          :action="deepening"
          :title="t('research.gap.deepen')"
          :verb="t('research.shared.verbLoad')"
          :rows="domainLines"
          :facts="deepenFacts"
          :up-to="false"
        />

        <div
          class="flex gap-6 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-line)]"
          role="tablist"
          :aria-label="t('research.gap.tabsLabel')"
        >
          <button
            v-for="view in GAP_VIEWS"
            :key="view"
            type="button"
            role="tab"
            :aria-selected="tab === view"
            class="cursor-pointer border-b-2 pb-2.5 text-[15px] whitespace-nowrap"
            :class="
              tab === view
                ? 'border-fg text-fg'
                : 'border-transparent text-fg-2 hover:text-fg'
            "
            :data-tab="view"
            @click="tab = view"
          >
            {{ t(`research.gap.tabs.${view}`) }}
            <span class="text-[13px] text-fg-3">{{
              number(counts[view])
            }}</span>
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <RhSearchField
            v-model="search"
            :label="t('research.shared.keywordContains')"
          />
          <ResearchRangeFilter
            v-model="volume"
            :label="t('research.shared.volume')"
          />
          <ResearchRangeFilter
            v-model="difficulty"
            :label="t('research.shared.difficulty')"
          />
          <ResearchRangeFilter
            v-model="rankRange"
            :label="t('research.shared.rank')"
          />
          <ResearchTermsFilter
            v-model="brandTerms"
            :label="t('research.gap.hideBrand')"
            :empty-text="t('research.shared.noTerm')"
          />
          <label
            v-if="uncertain"
            class="flex cursor-pointer items-center gap-2.5 px-1"
          >
            <Switch v-model:model-value="hideUncertain" />
            <span class="text-sm text-fg">{{
              t("research.gap.hideUncertain")
            }}</span>
          </label>
          <div class="ml-auto max-sm:ml-0">
            <AppFilterSelect
              :model-value="`${sort.key}:${sort.dir}`"
              :label="t('research.gap.sorted')"
              :options="sortOptions"
              @update:model-value="pickSort"
            />
          </div>
        </div>

        <div class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card">
          <ResearchSelectionBar
            :count="selected.length"
            :saving="saving"
            @save="save"
            @track="track"
            @clear="selected = []"
          >
            <ResearchExportMenu
              v-if="result.searchCuid"
              :load="exportFile"
              file-name="keyword-luecke"
            />
          </ResearchSelectionBar>
          <p
            v-if="pageRows.length === 0"
            class="px-3.5 py-6 text-sm text-fg-2"
            data-no-rows
          >
            {{ t("research.shared.noMatch") }}
          </p>
          <ResearchGapTable
            v-else
            :rows="pageRows"
            :competitors="competitorsOf(result)"
            :own-host="ownHost"
            :sort="sort"
            :selected="selected"
            @sort="sortBy"
            @toggle="toggle"
            @toggle-all="toggleAll"
          />
          <ResearchPager
            :page="page"
            :page-size="pageSize"
            :total="sorted.length"
            :page-sizes="PAGE_SIZES"
            @update:page="page = $event"
            @update:page-size="pageSize = $event"
          />
        </div>
      </template>

      <AppResearchTrackDialog
        v-if="tracking"
        :open="true"
        :project-id="projectId"
        :keywords="tracking"
        :location-code="shown?.locationCode ?? null"
        :language-code="shown?.languageCode ?? null"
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
