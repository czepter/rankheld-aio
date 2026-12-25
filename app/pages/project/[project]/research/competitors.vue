<script setup lang="ts">
/* Competitor discovery (RANKH-53): which domains rank for the same keywords.
   The block list and excluded domains are applied here, so changing them never
   costs anything. */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";

import type { KeywordSource } from "~/components/research/CompetitorForm.vue";
import { usePaidAction } from "~/composables/usePaidAction";
import { usePriceFacts } from "~/composables/usePriceFacts";
import { useResearchHistory } from "~/composables/useResearchHistory";
import { useResearchMarket } from "~/composables/useResearchMarket";
import {
  errorData,
  formatDay,
  isFreeQuote,
  relativeTime,
  termsOf,
} from "~/utils/research-ui";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import {
  isWithinDomain,
  parseDiscoveryKeywords,
  parseDomainInput,
  parseExcludedDomains,
} from "~~/shared/utils/competitor-research";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { lockedReasonKey } from "~/utils/locked-reason";
import {
  DEFAULT_DISCOVERY_RESULT_TYPES,
  DISCOVERY_MAX_EXCLUDED_DOMAINS,
  DISCOVERY_MAX_KEYWORDS,
  DISCOVERY_RESULT_TYPES,
  type AddDiscoveredResult,
  type DiscoveredDomain,
  type DiscoveryOpened,
  type DiscoveryResult,
  type DiscoveryResultType,
  type ResearchEstimate,
} from "~~/shared/types/competitor-research";
import type { ResearchSearchSummary } from "~~/shared/types/research-history";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "research.competitors.title",
});

type Request = {
  keywords: string[];
  locationCode: number;
  languageCode: string;
  resultTypes: DiscoveryResultType[];
  excludeDomains: string[];
  useBlocklist: boolean;
};
type StoredParams = {
  keywords: string[];
  locationCode: number;
  languageCode: string;
  resultTypes: DiscoveryResultType[];
};

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t, locale } = useI18n();

const projectId = String(route.params.project);
const projectApi = `/api/projects/${encodeURIComponent(projectId)}`;
const api = `${projectApi}/research/competitors`;
const link = (path: string) => localePath(`/project/${projectId}${path}`);
const post = <T,>(url: string, body: unknown) =>
  $fetch<T>(url, { method: "POST", body: body as Record<string, unknown> });
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const history = useResearchHistory(projectId, "competitors");
const market = useResearchMarket(projectId);
const marketOpen = ref(false);
const { can } = useProjectCapabilities();
const priceFacts = usePriceFacts();

/* The project's own keyword lists, to start from. */
type ListedKeyword = {
  keyword: string;
  locationCode: number;
  languageCode: string;
};
const { data: tracked } = useAsyncData(`research-tracked:${projectId}`, () =>
  $fetch<{ keywords: ListedKeyword[] }>(`${projectApi}/tracked-keywords`, {
    headers,
  }),
);
const { data: saved } = useAsyncData(
  () => `research-saved:${projectId}:${market.locationCode.value}`,
  () =>
    $fetch<{ items: ListedKeyword[]; total: number }>(
      `${projectApi}/saved-keywords`,
      {
        query: { location: market.locationCode.value, pageSize: 100 },
        headers,
      },
    ),
  { watch: [market.locationCode] },
);
const inMarket = (list: ListedKeyword[] | undefined) => [
  ...new Set(
    (list ?? [])
      .filter(
        (k) =>
          k.locationCode === market.locationCode.value &&
          k.languageCode === market.languageCode.value,
      )
      .map((k) => k.keyword),
  ),
];
const trackedWords = computed(() => inMarket(tracked.value?.keywords));
const savedWords = computed(() => inMarket(saved.value?.items));
const savedTotal = computed(() => saved.value?.total ?? 0);

/* The form. */
const source = ref<KeywordSource>("typed");
const text = ref("");
const takenOf = ref<number | null>(null);
const resultTypes = ref<DiscoveryResultType[]>([
  ...DEFAULT_DISCOVERY_RESULT_TYPES,
]);
const excluded = ref("");
const blocklist = ref(true);
const panel = ref(true);

function pickSource(next: KeywordSource) {
  source.value = next;
  takenOf.value = null;
  if (next === "typed") return;
  const words = next === "tracked" ? trackedWords.value : savedWords.value;
  const total = next === "tracked" ? words.length : savedTotal.value;
  text.value = words.slice(0, DISCOVERY_MAX_KEYWORDS).join("\n");
  takenOf.value = total > DISCOVERY_MAX_KEYWORDS ? total : null;
}

const lines = computed(() => [
  ...new Set(
    text.value
      .split("\n")
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean),
  ),
]);
const parsedKeywords = computed(() => parseDiscoveryKeywords(text.value));
const parsedExcluded = computed(() =>
  parseExcludedDomains(termsOf(excluded.value)),
);
const formError = computed(() => {
  if (lines.value.length === 0) return null;
  if (lines.value.length > DISCOVERY_MAX_KEYWORDS) {
    return t("research.competitors.errors.tooMany", {
      max: DISCOVERY_MAX_KEYWORDS,
      count: lines.value.length,
    });
  }
  if (!parsedKeywords.value.ok) {
    return t(
      parsedKeywords.value.code === "keyword_too_long"
        ? "research.competitors.errors.tooLong"
        : "research.competitors.errors.invalid",
    );
  }
  if (!parsedExcluded.value.ok) {
    return t("research.competitors.errors.excluded");
  }
  return null;
});

const request = computed<Request | null>(() =>
  parsedKeywords.value.ok && !formError.value && resultTypes.value.length > 0
    ? {
        keywords: parsedKeywords.value.keywords,
        locationCode: market.locationCode.value,
        languageCode: market.languageCode.value,
        resultTypes: resultTypes.value,
        excludeDomains: [],
        useBlocklist: false,
      }
    : null,
);

/* The result. */
const result = ref<DiscoveryResult | null>(null);
/** What the result on screen was searched with. */
let shownParams: StoredParams | null = null;
const loading = ref(false);
const message = ref<string | null>(null);
const selected = ref<string[]>([]);
const filterText = ref("");
const showHidden = ref(false);
const showDeclined = ref(false);
const sort = ref<{ key: string; dir: "asc" | "desc" }>({
  key: "shared",
  dir: "desc",
});

function show(next: DiscoveryResult) {
  result.value = next;
  shownParams = {
    keywords: next.keywordsUsed,
    locationCode: next.market.locationCode,
    languageCode: next.market.languageCode,
    resultTypes: next.resultTypes,
  };
  panel.value = false;
  selected.value = [];
  message.value = null;
  showHidden.value = false;
  if (next.searchCuid) {
    void router.replace({ query: { search: next.searchCuid } });
  }
  void history.refresh();
}

function errorText(error: unknown) {
  const { code } = errorData(error);
  return code === "market_not_covered"
    ? t("research.shared.marketRefused")
    : undefined;
}

const searching = usePaidAction({
  projectId,
  input: () => request.value,
  estimate: (input: Request | null) =>
    post<ResearchEstimate>(`${api}/estimate`, input),
  run: async (input: Request | null, consent) => {
    loading.value = true;
    try {
      return await post<DiscoveryResult>(api, { ...input, ...consent });
    } finally {
      loading.value = false;
    }
  },
  onDone: show,
  errorText,
});

const facts = computed(() =>
  priceFacts(
    searching.estimate,
    [
      t(
        "research.shared.calls",
        { n: searching.estimate?.units ?? 1 },
        searching.estimate?.units ?? 1,
      ),
      t(
        "research.competitors.keywordsN",
        { n: request.value?.keywords.length ?? 0 },
        request.value?.keywords.length ?? 0,
      ),
    ].join(" · "),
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
  const input = request.value;
  if (!input || !can("project.spend")) return;
  previewTimer = setTimeout(async () => {
    try {
      const quote = await post<ResearchEstimate>(`${api}/estimate`, input);
      if (ticket === previewTicket) {
        preview.value = isFreeQuote(quote) ? "free" : "paid";
      }
    } catch {
      /* The click asks again and says why. */
    }
  }, 500);
}
onBeforeUnmount(() => clearTimeout(previewTimer));

function submit() {
  if (!request.value) return;
  void searching.open();
}

function fillForm(params: StoredParams) {
  source.value = "typed";
  takenOf.value = null;
  text.value = params.keywords.join("\n");
  resultTypes.value = [...params.resultTypes];
  market.set(params.locationCode, params.languageCode);
}

/* "Erneut abrufen": the search on screen, not what the form holds meanwhile. */
async function refetch() {
  if (shownParams) fillForm(shownParams);
  await nextTick();
  submit();
}

async function open(cuid: string, params?: StoredParams) {
  searching.cancel();
  message.value = null;
  if (params) fillForm(params);
  loading.value = true;
  let opened: DiscoveryOpened;
  try {
    opened = await $fetch<DiscoveryOpened>(
      `${api}/searches/${encodeURIComponent(cuid)}`,
    );
  } catch {
    message.value = t("research.shared.openFailed");
    return;
  } finally {
    loading.value = false;
  }
  if (!opened.expired) {
    show(opened.result);
    return;
  }
  /* Nothing is stored any more: show the price of fetching it again. */
  panel.value = true;
  if (!can("project.spend")) {
    message.value = t(lockedReasonKey("project.spend"));
    return;
  }
  await nextTick();
  await searching.open();
}

const openEntry = (entry: ResearchSearchSummary) =>
  open(entry.cuid, entry.params as StoredParams);

const typeNames = (types: DiscoveryResultType[]) =>
  types.map((type) => t(`research.competitors.types.${type}`)).join(", ");
const describeSearch = (entry: ResearchSearchSummary) => {
  const params = entry.params as StoredParams;
  return {
    title: `${t("research.competitors.keywordsN", { n: params.keywords.length }, params.keywords.length)} · ${market.countryName(params.locationCode)}`,
    sub: typeNames(params.resultTypes),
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

/* What the switches hide, without asking the server. */
const excludedHosts = computed(() =>
  termsOf(excluded.value)
    .map((term) => parseDomainInput(term))
    .flatMap((parsed) => (parsed.ok ? [parsed.host] : [])),
);
const isHidden = (row: DiscoveredDomain) =>
  row.status !== "own" &&
  (excludedHosts.value.some((domain) => isWithinDomain(row.domain, domain)) ||
    (row.status === "new" &&
      blocklist.value &&
      AGGREGATOR_DOMAIN_BLOCKLIST.some((domain) =>
        isWithinDomain(row.domain, domain),
      )));
const listed = computed(() =>
  (result.value?.domains ?? []).filter((row) => row.status !== "declined"),
);
const hidden = computed(() => listed.value.filter(isHidden));
const declined = computed(() =>
  (result.value?.domains ?? []).filter((row) => row.status === "declined"),
);
const SORT_VALUE: Record<string, (row: DiscoveredDomain) => number | null> = {
  shared: (row) => row.sharedKeywords,
  avgPosition: (row) => row.avgPosition,
  traffic: (row) => row.estimatedTraffic,
  visibility: (row) => row.providerVisibility,
};
const rows = computed(() => {
  const needle = filterText.value.trim().toLowerCase();
  const list = listed.value.filter(
    (row) =>
      (showHidden.value || !isHidden(row)) &&
      (!needle || row.domain.includes(needle)),
  );
  const value = SORT_VALUE[sort.value.key]!;
  const direction = sort.value.dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (x - y) * direction;
  });
});
function sortBy(key: string) {
  const dir: "asc" | "desc" =
    sort.value.key === key
      ? sort.value.dir === "desc"
        ? "asc"
        : "desc"
      : key === "avgPosition"
        ? "asc"
        : "desc";
  sort.value = { key, dir };
}

/* A hidden or filtered row is not part of the selection. */
const picked = computed(() =>
  selected.value.filter((domain) =>
    rows.value.some((row) => row.domain === domain && row.status === "new"),
  ),
);
const toggle = (domain: string) => {
  selected.value = selected.value.includes(domain)
    ? selected.value.filter((d) => d !== domain)
    : [...selected.value, domain];
};

function setStatus(domains: string[], status: DiscoveredDomain["status"]) {
  if (!result.value) return;
  result.value = {
    ...result.value,
    domains: result.value.domains.map((row) =>
      domains.includes(row.domain) ? { ...row, status } : row,
    ),
  };
}

const busy = ref<string | null>(null);
const adding = ref(false);
async function add(domains: string[]) {
  if (adding.value || domains.length === 0) return;
  adding.value = true;
  busy.value = domains.length === 1 ? domains[0]! : null;
  message.value = null;
  try {
    const answer = await post<AddDiscoveredResult>(`${api}/add`, { domains });
    const onBoard = [
      ...answer.added.map((a) => a.domain),
      ...answer.skipped
        .filter((s) => s.reason === "already_tracked")
        .map((s) => s.domain),
    ];
    setStatus(onBoard, "tracked");
    selected.value = selected.value.filter((d) => !onBoard.includes(d));
    const refused = answer.skipped.find((s) => s.reason !== "already_tracked");
    if (refused) {
      message.value = t(`research.competitors.skipped.${refused.reason}`, {
        limit: answer.limit,
      });
    }
  } catch {
    message.value = t("research.shared.addFailed");
  } finally {
    adding.value = false;
    busy.value = null;
  }
}

async function decline(domain: string) {
  busy.value = domain;
  message.value = null;
  try {
    await $fetch(
      `${projectApi}/competitors/suggestions/${encodeURIComponent(domain)}/decline`,
      { method: "POST" },
    );
    setStatus([domain], "declined");
    selected.value = selected.value.filter((d) => d !== domain);
  } catch {
    message.value = t("research.competitors.declineFailed");
  } finally {
    busy.value = null;
  }
}

const exportFile = (format: "csv" | "tsv") =>
  $fetch<Blob>(`${api}/export`, {
    method: "POST",
    body: {
      searchCuid: result.value!.searchCuid,
      format,
      locale: locale.value === "de" ? "de" : "en",
      domains: rows.value.map((row) => row.domain),
    },
    responseType: "blob",
  });

const asOf = computed(() => {
  const at = result.value?.fetchedAt;
  if (!at) return null;
  return t("research.shared.asOf", {
    when: result.value?.stale
      ? formatDay(at, locale.value)
      : relativeTime(at, locale.value, t),
  });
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
    : t("research.competitors.submit"),
);
const PRIMARY =
  "inline-flex h-[34px] cursor-pointer items-center justify-center rounded-md bg-fg px-3.5 text-sm font-medium whitespace-nowrap text-on-fg hover:bg-fg/90 disabled:cursor-default disabled:opacity-50 max-sm:w-full";
const GHOST =
  "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md bg-raised px-[11px] text-[13px] font-medium text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50";
const TEXT_LINK =
  "cursor-pointer text-[13px] text-blue underline decoration-blue/40 underline-offset-[3px]";
</script>

<template>
  <div class="flex flex-col gap-5 px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="t('research.competitors.title')" />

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
        <form novalidate @submit.prevent="submit">
          <!-- A disabled default button keeps Enter from submitting. -->
          <AppCapabilityGate capability="project.spend">
            <template #locked
              ><button type="submit" disabled hidden
            /></template>
          </AppCapabilityGate>
          <template v-if="panel">
            <div class="flex flex-wrap justify-end gap-2">
              <ResearchRecentSearches
                :searches="history.searches.value"
                :describe="describeSearch"
                @open="openEntry"
                @remove="history.remove"
              />
              <button
                v-if="result"
                type="button"
                :class="GHOST"
                @click="panel = false"
              >
                {{ t("research.shared.close") }}
              </button>
            </div>
            <ResearchCompetitorForm
              v-model:text="text"
              v-model:result-types="resultTypes"
              v-model:excluded="excluded"
              v-model:blocklist="blocklist"
              :source="source"
              :count="lines.length"
              :tracked-count="trackedWords.length"
              :saved-count="savedTotal"
              :taken-of="takenOf"
              :error="formError"
              @update:source="pickSource"
            >
              <template #market>
                <ResearchMarketSelect
                  v-model:open="marketOpen"
                  :location-code="market.locationCode.value"
                  :language-code="market.languageCode.value"
                  :label="market.label.value"
                  block
                  @update:location-code="market.locationCode.value = $event"
                  @update:language-code="market.languageCode.value = $event"
                />
              </template>
              <div class="flex flex-col gap-3">
                <div class="flex justify-end">
                  <AppCapabilityGate
                    capability="project.spend"
                    :label="submitLabel"
                    ><button
                      type="submit"
                      :class="PRIMARY"
                      :disabled="!request || searching.phase === 'running'"
                      data-search-submit
                    >
                      {{ submitLabel }}
                    </button></AppCapabilityGate
                  >
                </div>
                <AppPaidActionConfirm
                  :action="searching"
                  :title="t('research.competitors.submit')"
                  :verb="t('research.shared.verbFetch')"
                  :facts="facts"
                  :up-to="false"
                />
              </div>
            </ResearchCompetitorForm>
          </template>

          <div v-else class="flex flex-col gap-3">
            <div class="flex flex-wrap items-center gap-2.5">
              <ResearchMarketSelect
                v-model:open="marketOpen"
                :location-code="market.locationCode.value"
                :language-code="market.languageCode.value"
                :label="market.label.value"
                @update:location-code="market.locationCode.value = $event"
                @update:language-code="market.languageCode.value = $event"
              />
              <Popover>
                <PopoverTrigger as-child>
                  <button
                    type="button"
                    class="inline-flex h-[34px] max-w-full cursor-pointer items-center gap-2 rounded-md bg-raised px-3 text-[13.5px] text-fg hover:bg-btn-hover"
                  >
                    <span class="text-fg-3">{{
                      t("research.competitors.results")
                    }}</span>
                    <span class="truncate">{{ typeNames(resultTypes) }}</span>
                    <Icon
                      name="lucide:chevron-down"
                      class="size-3.5 shrink-0 text-fg-3"
                      aria-hidden="true"
                    />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" class="w-56 p-3">
                  <label
                    v-for="type in DISCOVERY_RESULT_TYPES"
                    :key="type"
                    class="flex cursor-pointer items-center gap-2 py-1 text-sm text-fg"
                  >
                    <input
                      type="checkbox"
                      class="size-4 accent-blue"
                      :checked="resultTypes.includes(type)"
                      :disabled="
                        resultTypes.length === 1 && resultTypes[0] === type
                      "
                      @change="
                        resultTypes = resultTypes.includes(type)
                          ? resultTypes.filter((v) => v !== type)
                          : DISCOVERY_RESULT_TYPES.filter(
                              (v) => v === type || resultTypes.includes(v),
                            )
                      "
                    />
                    {{ t(`research.competitors.types.${type}`) }}
                  </label>
                </PopoverContent>
              </Popover>
              <button
                type="button"
                :class="GHOST"
                data-edit-keywords
                @click="panel = true"
              >
                {{
                  t(
                    "research.competitors.editKeywords",
                    { n: lines.length },
                    lines.length,
                  )
                }}
              </button>
              <div
                class="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full"
              >
                <ResearchRecentSearches
                  :searches="history.searches.value"
                  :describe="describeSearch"
                  @open="openEntry"
                  @remove="history.remove"
                />
                <AppCapabilityGate
                  capability="project.spend"
                  :label="submitLabel"
                  ><button
                    type="submit"
                    :class="PRIMARY"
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
              :title="t('research.competitors.submit')"
              :verb="t('research.shared.verbFetch')"
              :facts="facts"
              :up-to="false"
            />
          </div>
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
      <ResearchNotice v-if="message" tone="bad" :text="message" data-message />

      <ResearchTableSkeleton v-if="loading" />

      <template v-else-if="result">
        <ResearchNotice
          v-if="result.stale"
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

        <ResearchStatePanel
          v-if="result.domains.length === 0"
          icon="lucide:search"
          :text="
            t('research.competitors.noData', {
              market: market.countryName(result.market.locationCode),
            })
          "
        />

        <template v-else>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <RhSearchField
              v-model="filterText"
              :label="t('research.competitors.filterDomain')"
            />
            <label class="flex cursor-pointer items-center gap-2.5">
              <Switch v-model:model-value="blocklist" />
              <span class="text-sm text-fg">{{
                t("research.competitors.blocklist")
              }}</span>
            </label>
            <ResearchTermsFilter
              :model-value="termsOf(excluded)"
              :label="t('research.shared.exclude')"
              :summary="
                t('research.competitors.form.of', {
                  count: termsOf(excluded).length,
                  max: DISCOVERY_MAX_EXCLUDED_DOMAINS,
                })
              "
              :placeholder="t('research.competitors.form.excludedPlaceholder')"
              @update:model-value="excluded = $event.join(', ')"
            />
            <div class="ml-auto flex items-center gap-3">
              <AppCapabilityGate capability="project.write">
                <span class="text-[13px] text-fg-3" aria-live="polite">
                  {{ t("research.shared.selected", { count: picked.length }) }}
                </span>
              </AppCapabilityGate>
              <AppCapabilityGate capability="project.write"
                ><button
                  type="button"
                  class="inline-flex h-[30px] cursor-pointer items-center rounded-md bg-fg px-[11px] text-[13px] font-medium text-on-fg hover:bg-fg/90 disabled:cursor-default disabled:opacity-50"
                  :disabled="picked.length === 0 || adding"
                  data-add-selected
                  @click="add(picked)"
                >
                  {{ t("research.competitors.addToBoard") }}
                </button></AppCapabilityGate
              >
            </div>
          </div>

          <div class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card">
            <ResearchCompetitorTable
              :rows="rows"
              :keyword-count="result.keywordsUsed.length"
              :sort="sort"
              :selected="selected"
              :board-href="link('/serp-tracking/competitors')"
              :busy="busy"
              @sort="sortBy"
              @toggle="toggle"
              @add="add([$event])"
              @decline="decline"
            />
            <div
              class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2"
            >
              <p>
                {{
                  t(
                    "research.competitors.domainsN",
                    { n: rows.length },
                    rows.length,
                  )
                }}<template v-if="hidden.length">
                  ·
                  {{
                    t("research.competitors.hidden", { count: hidden.length })
                  }}</template
                >
              </p>
              <button
                v-if="hidden.length"
                type="button"
                :class="TEXT_LINK"
                data-show-hidden
                @click="showHidden = !showHidden"
              >
                {{
                  showHidden
                    ? t("research.competitors.hideAgain")
                    : t("research.competitors.showHidden")
                }}
              </button>
              <span class="ml-auto">{{ asOf }}</span>
              <ResearchExportMenu
                v-if="result.searchCuid"
                :load="exportFile"
                file-name="wettbewerber"
              />
            </div>
            <div v-if="declined.length" class="border-t border-line">
              <button
                type="button"
                class="flex w-full cursor-pointer items-center gap-2 px-3.5 py-3 text-[13px] text-fg-2 hover:text-fg"
                :aria-expanded="showDeclined"
                data-show-declined
                @click="showDeclined = !showDeclined"
              >
                <Icon
                  :name="
                    showDeclined
                      ? 'lucide:chevron-down'
                      : 'lucide:chevron-right'
                  "
                  class="size-4"
                  aria-hidden="true"
                />
                {{
                  t("research.competitors.showDeclined", {
                    count: declined.length,
                  })
                }}
              </button>
              <ul v-if="showDeclined">
                <li
                  v-for="row in declined"
                  :key="row.domain"
                  class="flex justify-between gap-3 border-t border-line-soft px-3.5 py-2.5 pl-[38px] text-sm text-fg-2"
                >
                  <span>{{ row.domain }}</span>
                  <span v-if="row.sharedKeywords !== null">{{
                    t("research.competitors.sharedOf", {
                      count: row.sharedKeywords,
                      total: result.keywordsUsed.length,
                    })
                  }}</span>
                </li>
              </ul>
            </div>
          </div>
        </template>
      </template>
    </template>
  </div>
</template>
