<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import AppPaidActionConfirm from "~/components/app/PaidActionConfirm.vue";
import type { CostRow } from "~/composables/useMoney";
import { usePaidAction, type CostConsent } from "~/composables/usePaidAction";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import {
  emptyForm,
  formOf,
  formatStamp,
  formatShortStamp,
  formatFigure,
  noFilters,
  parseSort,
  searchBody,
  seedTerms,
  toExportFilter,
  viewRows,
  type ResultFilters,
  type SearchBody,
  type SortChoice,
} from "~/utils/research-keywords";
import {
  MAX_RESEARCH_SEEDS,
  type KeywordResearchCostRow,
  type KeywordResearchEstimate,
  type KeywordResearchList,
  type KeywordResearchResult,
  type KeywordResearchSearchSummary,
  type SuggestedSeed,
} from "~~/shared/types/keyword-research";
import type { ShownAmounts } from "~~/shared/utils/cost-estimate";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.research.keywords",
});

type Estimate = ShownAmounts<KeywordResearchEstimate>;
type Missing = {
  seeds: string[];
  partial?: string[];
  localVolumes?: string[];
  overview?: boolean;
} | null;
type Opened =
  | { expired: false; result: KeywordResearchResult; missing: Missing }
  | { expired: true; search: { cuid: string } };

/** What is on screen: a result, how it was asked for and how it got here. */
type View = {
  result: KeywordResearchResult;
  body: SearchBody;
  /** Set when it was opened from "Letzte Suchen". */
  openedAt: string | null;
  missing: Missing;
};

const route = useRoute();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const money = useMoney();
const { isAdmin } = useAuth();
const projectId = route.params.project as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const { data: history, refresh: refreshHistory } = await useAsyncData(
  `research-searches:${projectId}`,
  () =>
    $fetch<{ searches: KeywordResearchSearchSummary[] }>(
      `${base}/research/keywords/searches`,
      { headers },
    ),
  { default: () => ({ searches: [] as KeywordResearchSearchSummary[] }) },
);
const { can, ready } = useProjectCapabilities();
/* The role has to be there before deciding whether to ask for suggestions. */
await ready;
const { data: suggestions } = await useAsyncData(
  `research-seeds:${projectId}`,
  async () =>
    /* Suggestions only fill the paid search, and the route says so. */
    can("project.spend")
      ? $fetch<{ seeds: SuggestedSeed[] }>(`${base}/research/keywords/seeds`, {
          headers,
        })
      : { seeds: [] as SuggestedSeed[] },
  { default: () => ({ seeds: [] as SuggestedSeed[] }) },
);
const { data: defaults } = await useAsyncData(
  `serp-defaults:${projectId}`,
  () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(`${base}/serp-defaults`, { headers }),
);

const names = useMarketNames();

const form = ref(emptyForm());
watch(
  defaults,
  (value) => {
    if (!value || form.value.locationCode !== null) return;
    form.value = {
      ...form.value,
      locationCode: value.defaultSerpLocationCode,
      languageCode: value.defaultSerpLanguageCode,
    };
  },
  { immediate: true },
);

const view = ref<View | null>(null);
/** A search whose answers are gone: only its date and "Neu abrufen" are left. */
const expired = ref<KeywordResearchSearchSummary | null>(null);
const opening = ref(false);
const openFailed = ref(false);

const seedIndex = ref(0);
const filters = ref<ResultFilters>(noFilters());
const sort = ref<SortChoice>("volume:desc");
const selected = ref<string[]>([]);
const notice = ref<string | null>(null);

watch(seedIndex, () => {
  filters.value = noFilters();
  selected.value = [];
  notice.value = null;
});

const seed = computed(() => view.value?.result.seeds[seedIndex.value] ?? null);
const basic = computed(() => view.value?.result.coverage === "basic");
const rows = computed(() => seed.value?.rows ?? []);
const selectedRows = computed(() =>
  rows.value.filter((row) => selected.value.includes(row.normalizedKeyword)),
);

function show(next: View) {
  view.value = next;
  expired.value = null;
  const first = next.result.seeds.findIndex((entry) => !entry.error);
  seedIndex.value = Math.max(0, first);
  filters.value = noFilters();
  selected.value = [];
  notice.value = null;
}

/* The price of a search: per the estimate, with the ceiling where `auto` may
   add a call. */
const quote = ref<Estimate | null>(null);
async function estimate(body: SearchBody): Promise<Estimate> {
  const answer = await $fetch<Estimate>(`${base}/research/keywords/estimate`, {
    method: "POST",
    body,
  });
  quote.value = answer;
  const open = answer.seeds.filter((entry) => !entry.cached);
  return {
    ...answer,
    blocked: open.length > 0 && open.every((entry) => entry.blocked),
  } as Estimate;
}
const run = (body: SearchBody, consent: CostConsent) =>
  $fetch<KeywordResearchResult>(`${base}/research/keywords`, {
    method: "POST",
    body: {
      ...body,
      ...consent,
    },
  });
const errorText = (error: unknown) =>
  (error as { data?: { data?: { code?: string } } }).data?.data?.code ===
  "provider_not_configured"
    ? t("research.keywords.providerMissing.title")
    : undefined;

async function finished(result: KeywordResearchResult, body: SearchBody) {
  show({ result, body, openedAt: null, missing: null });
  await refreshHistory();
}

/* The result carries the body that bought it: the form may have changed while
   the search ran, and "Neu abrufen" must buy the same search again. */
const paid = usePaidAction({
  projectId,
  input: () => searchBody(form.value),
  estimate,
  run: async (body, consent) => ({ body, result: await run(body, consent) }),
  onDone: ({ body, result }) => finished(result, body),
  errorText,
});

/* "Neu abrufen" and "Erneut versuchen" buy the shown search again, whatever
   the form says by now. */
const againBody = ref<SearchBody | null>(null);
/* The bar opens under the clicked button: in the card of an older result, or
   else under the notice of what is missing. */
const againInOlder = ref(false);
const again = usePaidAction({
  projectId,
  input: () => againBody.value!,
  estimate,
  run,
  onDone: (result) => finished(result, againBody.value!),
  errorText,
});

async function searchAgain(body: SearchBody, inOlder = false) {
  paid.cancel();
  again.cancel();
  againBody.value = body;
  againInOlder.value = inOlder;
  await nextTick();
  await again.open();
}

function search() {
  again.cancel();
  return paid.open();
}

async function openSearch(summary: KeywordResearchSearchSummary) {
  paid.cancel();
  again.cancel();
  opening.value = true;
  openFailed.value = false;
  form.value = formOf(summary);
  try {
    const answer = await $fetch<Opened>(
      `${base}/research/keywords/searches/${summary.cuid}`,
    );
    if (answer.expired) {
      view.value = null;
      expired.value = summary;
      return;
    }
    const oldest = answer.result.seeds
      .flatMap((entry) => (entry.fetchedAt ? [entry.fetchedAt] : []))
      .sort()[0];
    show({
      result: answer.result,
      body: searchBody(formOf(summary)),
      openedAt: oldest ?? summary.createdAt,
      missing: answer.missing,
    });
  } catch {
    openFailed.value = true;
  } finally {
    opening.value = false;
  }
}

/* ---------- what is missing from the shown result ---------- */

type Gap = { seed: string; text: string };
const gaps = computed<Gap[]>(() => {
  const shown = view.value;
  if (!shown) return [];
  return shown.result.seeds.flatMap((entry) => {
    const quoted = { seed: entry.seed };
    if (entry.error || shown.missing?.seeds.includes(entry.seed)) {
      return [
        { seed: entry.seed, text: t("research.keywords.gap.seed", quoted) },
      ];
    }
    if (
      entry.notice === "partial" ||
      shown.missing?.partial?.includes(entry.seed)
    ) {
      return [
        { seed: entry.seed, text: t("research.keywords.gap.part", quoted) },
      ];
    }
    return [];
  });
});
const localVolumeMissing = computed(
  () =>
    !!view.value?.result.localVolumeError ||
    !!view.value?.missing?.localVolumes?.length,
);
const providerMissing = computed(() =>
  view.value?.result.seeds.some(
    (entry) =>
      (entry.error ?? entry.partialError)?.code === "provider_not_configured",
  ),
);

/* ---------- market names ---------- */

const formMarket = computed(() =>
  form.value.locationCode !== null && form.value.languageCode
    ? names.market(form.value.locationCode, form.value.languageCode)
    : "",
);
const places = computed(() => {
  const market = view.value?.result.market;
  if (!market?.isLocal) return { local: "", national: "" };
  return {
    local: names.place(market.locationCode),
    national: names.place(market.nationalLocationCode),
  };
});

/* ---------- history and suggestions ---------- */

const searches = computed(() => history.value.searches);
const marketOf = (entry: KeywordResearchSearchSummary) =>
  names.market(entry.locationCode, entry.languageCode);
const spentOf = (entry: KeywordResearchSearchSummary) =>
  [
    entry.costUsd === null
      ? null
      : t("research.keywords.history.spent", {
          amount: money.usd(entry.costUsd),
        }),
    formatShortStamp(entry.createdAt, locale.value),
  ]
    .filter(Boolean)
    .join(" · ");
const cachedOf = (entry: KeywordResearchSearchSummary) =>
  entry.cachedUntil && new Date(entry.cachedUntil).getTime() > Date.now()
    ? t("research.keywords.history.cachedUntil", {
        date: formatShortStamp(entry.cachedUntil, locale.value),
      })
    : null;

const groups = computed(() =>
  (["gsc", "context"] as const)
    .map((source) => ({
      source,
      seeds: suggestions.value.seeds.filter((entry) => entry.source === source),
    }))
    .filter((group) => group.seeds.length > 0),
);
function addSeed(keyword: string) {
  const terms = seedTerms(form.value.seeds);
  if (terms.includes(keyword) || terms.length >= MAX_RESEARCH_SEEDS) return;
  form.value = { ...form.value, seeds: [...terms, keyword].join("\n") };
}

const focusSeeds = () => document.getElementById("research-seeds")?.focus();
const newSearch = () => {
  form.value = { ...form.value, seeds: "" };
};

/* ---------- confirm bar texts ---------- */

const subtitleOf = (body: SearchBody) =>
  [
    t(
      "research.keywords.confirm.seeds",
      { count: body.seeds.length },
      body.seeds.length,
    ),
    t("research.keywords.confirm.ideas", { limit: body.limit }),
    t(`research.keywords.form.sources.${body.source}`),
    body.locationCode === undefined ? "" : names.place(body.locationCode),
  ]
    .filter(Boolean)
    .join(" · ");

const listNames = (lists: KeywordResearchList[]) =>
  new Intl.ListFormat(locale.value, { type: "conjunction" }).format(
    lists.map((list) =>
      t(
        `research.keywords.form.sources.${list === "adsIdeas" ? "ideas" : list}`,
      ),
    ),
  );
function costLabel(row: KeywordResearchCostRow, market: number): string {
  if (row.kind === "seed") {
    return t("research.keywords.confirm.seedLists", {
      seed: row.seed,
      lists: listNames(row.lists),
    });
  }
  if (row.kind === "local") {
    return t("research.keywords.confirm.localVolume", {
      place: names.place(market),
    });
  }
  const key = ["overviewOne", "overviewTwo"][row.terms - 1] ?? "overviewMany";
  return t(`research.keywords.confirm.${key}`, { count: row.terms });
}

/** "2 Abfragen · 0,042 $", or the units alone when the price is hidden. */
function costLine(row: KeywordResearchCostRow, market: number): CostRow {
  const label = costLabel(row, market);
  if (row.cached) {
    return {
      label,
      value: t(
        row.expectedUsd === null
          ? "research.keywords.confirm.cached"
          : "research.keywords.confirm.cachedFree",
      ),
    };
  }
  const line = money.row(label, row.expectedUsd, row.units);
  if (row.expectedUsd === null) return line;
  const calls = t(
    "research.keywords.confirm.calls",
    { count: row.units },
    row.units,
  );
  return { ...line, value: `${calls} · ${line.value}` };
}

const lines = computed(() => {
  const answer = quote.value;
  if (!answer) return undefined;
  const related = answer.assumptions.some(
    (assumption) => assumption.key === "relatedMayFollow",
  );
  return [
    ...answer.breakdown.map((row) => costLine(row, answer.market.locationCode)),
    money.row(
      t("research.keywords.confirm.expected"),
      answer.expectedUsd,
      answer.units,
    ),
    ...(answer.maxUsd === null
      ? []
      : [
          money.row(
            t(
              related
                ? "research.keywords.confirm.atMostRelated"
                : "research.keywords.confirm.atMost",
            ),
            answer.maxUsd,
            answer.units,
            { max: true },
          ),
        ]),
  ];
});

/* ---------- save, track, export ---------- */

const saveSource = () => ({
  from: {
    kind: "research",
    searchCuid: view.value!.result.search.cuid,
    seed: seed.value!.seed,
  },
  keywords: selectedRows.value.map((row) => row.keyword),
});

function saved() {
  const count = selectedRows.value.length;
  for (const row of selectedRows.value) row.isSaved = true;
  notice.value = t("research.keywords.save.done", { count }, count);
}

const trackOpen = ref(false);
const trackKeywords = ref<string[]>([]);
function openTracking() {
  trackKeywords.value = selectedRows.value.map((row) => row.keyword);
  trackOpen.value = true;
}

async function tracked(keywords: string[]) {
  for (const row of rows.value) {
    if (keywords.includes(row.keyword)) row.isTracked = true;
  }
  notice.value = t(
    "research.keywords.track.done",
    { count: keywords.length },
    keywords.length,
  );
  /* Keeps the figures of the search with the new keywords; costs nothing. */
  await $fetch(`${base}/research/keywords/metrics`, {
    method: "POST",
    body: {
      searchCuid: view.value!.result.search.cuid,
      seed: seed.value!.seed,
      keywords,
    },
  }).catch(() => undefined);
}

const exportBody = () => ({
  searchCuid: view.value!.result.search.cuid,
  seed: seed.value!.seed,
  ...(selectedRows.value.length
    ? { keywords: selectedRows.value.map((row) => row.keyword) }
    : { filter: toExportFilter(filters.value), ...parseSort(sort.value) }),
});
const exportable = computed(
  () =>
    selectedRows.value.length > 0 ||
    viewRows(rows.value, filters.value, sort.value).length > 0,
);

/* ---------- SERP preview ---------- */

const serpOpen = ref(false);
const serpKeyword = ref("");
function openSerp(keyword: string) {
  serpKeyword.value = keyword;
  serpOpen.value = true;
}
function markSerp(key: "isSaved" | "isTracked") {
  const row = rows.value.find((entry) => entry.keyword === serpKeyword.value);
  if (row) row[key] = true;
}
</script>

<template>
  <div class="flex flex-col gap-5 px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="t('research.keywords.title')">
      <template v-if="(view || expired) && searches.length" #actions>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <RhButton variant="secondary">
              {{ $t("research.keywords.history.title") }}
              <span class="text-fg-3">{{ searches.length }}</span>
              <Icon
                name="lucide:chevron-down"
                class="size-4 text-fg-3"
                aria-hidden="true"
              />
            </RhButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            class="max-h-96 w-80 max-w-[calc(100vw-2rem)] overflow-y-auto"
          >
            <DropdownMenuItem
              v-for="entry in searches"
              :key="entry.cuid"
              class="flex-col items-start gap-0.5"
              @select="openSearch(entry)"
            >
              <span class="w-full truncate text-fg">{{
                entry.seeds.join(", ")
              }}</span>
              <span class="text-[12.5px] text-fg-3">{{
                [marketOf(entry), spentOf(entry), cachedOf(entry)]
                  .filter(Boolean)
                  .join(" · ")
              }}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </RhPageHeader>

    <AppResearchForm
      v-model="form"
      :blocked="!!paid.blocked"
      :collapsible="!!view"
      :market="formMarket"
      @search="search"
      @reset="newSearch"
    >
      <div class="sm:ml-auto sm:max-w-[640px] sm:min-w-[520px]">
        <AppPaidActionConfirm
          :action="paid"
          :title="$t('research.keywords.confirm.title')"
          :subtitle="subtitleOf(searchBody(form))"
          :verb="$t('research.keywords.confirm.verb')"
          :rows="lines"
          block-note
          up-to
        />
      </div>
    </AppResearchForm>

    <p v-if="openFailed" role="alert" class="text-[13.5px] text-red">
      {{ $t("research.keywords.history.openFailed") }}
    </p>
    <div
      v-if="opening"
      class="h-40 animate-pulse rounded-xl bg-card shadow-card"
      role="status"
      :aria-label="$t('research.keywords.loading')"
    />

    <div v-if="expired" class="flex flex-col gap-3" data-expired>
      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card px-5 py-4 shadow-card"
      >
        <div>
          <p class="font-medium text-fg">
            {{
              $t("research.keywords.older.title", {
                date: formatStamp(expired.createdAt, locale),
              })
            }}
          </p>
          <p class="text-[13.5px] text-fg-2">{{ expired.seeds.join(", ") }}</p>
        </div>
        <AppCapabilityGate
          capability="project.spend"
          :label="$t('research.keywords.older.renew')"
          ><RhButton
            variant="secondary"
            data-renew
            @click="searchAgain(searchBody(formOf(expired)))"
          >
            {{ $t("research.keywords.older.renew") }}
          </RhButton></AppCapabilityGate
        >
      </div>
      <AppPaidActionConfirm
        :action="again"
        :title="$t('research.keywords.older.renew')"
        :verb="$t('research.keywords.older.verb')"
        :rows="lines"
        up-to
      />
    </div>

    <template v-if="view">
      <div
        v-if="view.openedAt"
        class="flex flex-col gap-3 rounded-xl bg-card px-5 py-4 shadow-card"
        data-older
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="font-medium text-fg">
            {{
              $t("research.keywords.older.title", {
                date: formatStamp(view.openedAt, locale),
              })
            }}
          </p>
          <AppCapabilityGate
            capability="project.spend"
            :label="$t('research.keywords.older.renew')"
            ><RhButton
              variant="secondary"
              data-renew
              @click="searchAgain(view.body, true)"
            >
              {{ $t("research.keywords.older.renew") }}
            </RhButton></AppCapabilityGate
          >
        </div>
        <AppPaidActionConfirm
          v-if="againInOlder"
          :action="again"
          :title="$t('research.keywords.older.renew')"
          :subtitle="subtitleOf(view.body)"
          :verb="$t('research.keywords.older.verb')"
          :rows="lines"
          up-to
        />
      </div>

      <div
        v-if="providerMissing"
        role="alert"
        class="rounded-xl bg-red-bg px-5 py-4"
      >
        <p class="font-medium text-fg">
          {{ $t("research.keywords.providerMissing.title") }}
        </p>
        <NuxtLink
          v-if="isAdmin"
          :to="localePath('/admin/dataforseo')"
          class="text-[13.5px] text-blue-ink underline underline-offset-2"
        >
          {{ $t("research.keywords.providerMissing.link") }}
        </NuxtLink>
        <p v-else class="text-[13.5px] text-fg-2">
          {{ $t("research.keywords.providerMissing.adminOnly") }}
        </p>
      </div>

      <div
        v-if="gaps.length || localVolumeMissing"
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-5 py-4"
        role="alert"
        data-gaps
      >
        <div>
          <p v-if="gaps.length" class="font-medium text-fg">
            {{
              $t("research.keywords.gap.title", {
                count: gaps.length,
                total: view.result.seeds.length,
              })
            }}
          </p>
          <p
            v-for="gap in gaps"
            :key="gap.seed"
            class="text-[13.5px] text-fg-2"
          >
            {{ gap.text }}
          </p>
          <p v-if="localVolumeMissing" class="text-[13.5px] text-fg-2">
            {{ $t("research.keywords.gap.local", { place: places.local }) }}
          </p>
        </div>
        <AppCapabilityGate
          capability="project.spend"
          :label="$t('research.keywords.gap.retry')"
          ><RhButton
            variant="secondary"
            data-retry
            @click="searchAgain(view.body)"
          >
            {{ $t("research.keywords.gap.retry") }}
          </RhButton></AppCapabilityGate
        >
      </div>

      <AppPaidActionConfirm
        v-if="!(view.openedAt && againInOlder)"
        :action="again"
        :title="$t('research.keywords.older.renew')"
        :subtitle="subtitleOf(view.body)"
        :verb="$t('research.keywords.older.verb')"
        :rows="lines"
        up-to
      />

      <div
        class="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-5 sm:overflow-visible sm:px-0 sm:pb-0"
      >
        <AppResearchSeedCard
          v-for="(entry, index) in view.result.seeds"
          :key="entry.seed"
          class="w-[85%] shrink-0 snap-start sm:w-auto"
          :seed="entry"
          :selected="index === seedIndex"
          :basic="basic"
          @select="seedIndex = index"
        />
      </div>

      <div
        v-if="seed && seed.rows.length === 0 && !seed.error"
        class="rounded-xl bg-card px-5 py-10 text-center shadow-card"
        data-empty
      >
        <p class="font-medium text-fg">
          {{ $t("research.keywords.empty.title") }}
        </p>
        <p class="mt-1 text-[13.5px] text-fg-2">
          {{ $t("research.keywords.empty.text") }}
        </p>
        <RhButton variant="secondary" class="mt-3" @click="focusSeeds">
          {{ $t("research.keywords.empty.change") }}
        </RhButton>
      </div>

      <AppResearchTable
        v-else-if="seed && seed.rows.length > 0"
        v-model:filters="filters"
        v-model:sort="sort"
        v-model:selected="selected"
        :rows="seed.rows"
        :local-place="places.local"
        :national-place="places.national"
        :basic="basic"
        @serp="openSerp"
      >
        <template #selection>
          <template v-if="selectedRows.length">
            <AppCapabilityGate capability="project.write">
              <span class="max-sm:hidden">
                <AppSaveKeywordsPopover
                  :project-id="projectId"
                  :count="selectedRows.length"
                  :source="saveSource"
                  @saved="saved"
                />
              </span>
            </AppCapabilityGate>
            <AppCapabilityGate capability="project.spend">
              <RhButton class="max-sm:hidden" data-track @click="openTracking">
                {{ $t("research.keywords.track.button") }}
              </RhButton>
            </AppCapabilityGate>
          </template>
          <AppRouteExportMenu
            :project-id="projectId"
            path="research/keywords/export"
            :body="exportBody"
            :disabled="!exportable"
          />
          <span v-if="notice" role="status" class="text-[13px] text-fg-2">{{
            notice
          }}</span>
        </template>
      </AppResearchTable>

      <!-- On a phone the actions of a selection stay within reach. -->
      <AppCapabilityGate v-if="selectedRows.length" capability="project.write"
        ><div
          class="sticky bottom-3 z-20 flex items-center gap-2 rounded-full border border-line bg-card px-4 py-2 shadow-md sm:hidden"
          data-tray
        >
          <span class="mr-auto text-[13.5px] text-fg">{{
            $t("research.keywords.selection.count", {
              count: selectedRows.length,
            })
          }}</span>
          <AppSaveKeywordsPopover
            :project-id="projectId"
            :count="selectedRows.length"
            :source="saveSource"
            @saved="saved"
          />
          <RhButton @click="openTracking">
            {{ $t("research.keywords.track.button") }}
          </RhButton>
        </div></AppCapabilityGate
      >
    </template>

    <template v-else-if="!expired && !opening">
      <RhCard
        v-if="groups.length"
        :title="t('research.keywords.suggestions.title')"
      >
        <div v-for="group in groups" :key="group.source" class="mt-3">
          <p class="mb-1.5 text-[13px] text-fg-2">
            {{ $t(`research.keywords.suggestions.${group.source}`) }}
          </p>
          <ul class="flex flex-wrap gap-1.5">
            <li v-for="entry in group.seeds" :key="entry.keyword">
              <button
                type="button"
                class="cursor-pointer rounded-full bg-raised px-3 py-1 text-[13px] text-fg hover:bg-btn-hover"
                @click="addSeed(entry.keyword)"
              >
                {{ entry.keyword }}
              </button>
            </li>
          </ul>
        </div>
      </RhCard>

      <RhCard
        v-if="searches.length"
        :title="t('research.keywords.history.title')"
      >
        <ul class="mt-2">
          <li
            v-for="entry in searches"
            :key="entry.cuid"
            class="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line-soft py-2.5 last:border-b-0"
            data-search-entry
          >
            <span class="min-w-0 flex-1 basis-56 truncate text-fg">{{
              entry.seeds.join(", ")
            }}</span>
            <span class="text-[13px] text-fg-2">{{ marketOf(entry) }}</span>
            <span class="text-[13px] text-fg-2 tabular-nums">{{
              $t(
                "research.keywords.card.ideas",
                { count: formatFigure(entry.resultRows, locale) },
                entry.resultRows,
              )
            }}</span>
            <span class="text-[13px] text-fg-2 tabular-nums">{{
              spentOf(entry)
            }}</span>
            <RhChip v-if="cachedOf(entry)">{{ cachedOf(entry) }}</RhChip>
            <button
              type="button"
              class="cursor-pointer text-[13.5px] text-blue-ink underline underline-offset-2"
              :aria-label="`${$t('research.keywords.history.open')}: ${entry.seeds.join(', ')}`"
              @click="openSearch(entry)"
            >
              {{ $t("research.keywords.history.open") }}
            </button>
          </li>
        </ul>
      </RhCard>
    </template>

    <AppResearchTrackDialog
      v-if="trackOpen && view"
      v-model:open="trackOpen"
      :project-id="projectId"
      :keywords="trackKeywords"
      :location-code="view.result.market.locationCode"
      :language-code="view.result.market.languageCode"
      :subtitle="
        t(
          'research.keywords.track.fromResearch',
          { count: trackKeywords.length },
          trackKeywords.length,
        )
      "
      @tracked="tracked"
    />
    <AppSerpPreviewPanel
      v-if="view"
      v-model:open="serpOpen"
      :project-id="projectId"
      :keyword="serpKeyword"
      :location-code="view.result.market.locationCode"
      :language-code="view.result.market.languageCode"
      @saved="markSerp('isSaved')"
      @tracked="markSerp('isTracked')"
    />
  </div>
</template>
