<script setup lang="ts">
/*
 * The "people also ask" questions of one search term, with the answer text and
 * the page that answers. A lookup is paid and stored: it stays openable under
 * "Letzte Suchen", also after the cache time, and a repeat costs again.
 */
import { computed, nextTick, onMounted, ref } from "vue";

import AppPaidActionConfirm from "~/components/app/PaidActionConfirm.vue";
import { useMoney } from "~/composables/useMoney";
import { usePaidAction, type CostConsent } from "~/composables/usePaidAction";
import { usePriceFacts } from "~/composables/usePriceFacts";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { useResearchHistory } from "~/composables/useResearchHistory";
import { useResearchMarket } from "~/composables/useResearchMarket";
import { stampText } from "~/utils/gsc-period";
import { errorData } from "~/utils/research-ui";
import type {
  PaaLookupExpired,
  PaaLookupParams,
  PaaLookupQuestion,
  PaaLookupShown,
} from "~~/shared/types/paa-lookup";
import type { ResearchSearchSummary } from "~~/shared/types/research-history";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.research.questions",
});

type Request = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
  clickDepth: number;
};
/** What the paid route answers besides a result. */
type Refusal =
  | { status: "daily_limit_reached"; dailyLimit: number }
  | { status: "provider_error" }
  | { status: "unknown_location_code" | "unknown_language_code" };

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t, locale } = useI18n();

const projectId = String(route.params.project);
const api = `/api/projects/${encodeURIComponent(projectId)}/research/questions`;
const post = <T,>(url: string, body: unknown) =>
  $fetch<T>(url, { method: "POST", body: body as Record<string, unknown> });
type PaidEstimateAnswer = {
  expectedUsd: number | null;
  maxUsd: number | null;
  units?: number;
  cached: boolean;
};

const history = useResearchHistory(projectId, "paa");
const market = useResearchMarket(projectId);
const marketOpen = ref(false);
const { can } = useProjectCapabilities();
const priceFacts = usePriceFacts();
const money = useMoney();

/* The form. */
const queryText = (name: string) => {
  const value = route.query[name];
  return typeof value === "string" ? value : null;
};
const keyword = ref(queryText("keyword") ?? "");
const device = ref<SerpKeywordDevice>(
  queryText("device") === "mobile" ? "mobile" : "desktop",
);
const clickDepth = ref("4");
const preLocation = Number(queryText("locationCode"));
const preLanguage = queryText("languageCode");
if (preLocation > 0 && preLanguage) market.set(preLocation, preLanguage);

const request = computed<Request | null>(() =>
  keyword.value.trim()
    ? {
        keyword: keyword.value.trim(),
        locationCode: market.locationCode.value,
        languageCode: market.languageCode.value,
        device: device.value,
        clickDepth: Number(clickDepth.value),
      }
    : null,
);

/* The result and how it is looked at. */
const shown = ref<PaaLookupShown | null>(null);
const selected = ref(0);
const detailOpen = ref(false);
const loading = ref(false);
const outcome = ref<null | "limit" | "failed" | "market" | "expired" | "open">(
  null,
);
const limitOf = ref(0);

const question = computed<PaaLookupQuestion | null>(
  () => shown.value?.questions[selected.value] ?? null,
);

function show(answer: PaaLookupShown) {
  shown.value = answer;
  selected.value = 0;
  detailOpen.value = false;
  outcome.value = null;
  if (answer.searchCuid) {
    void router.replace({ query: { search: answer.searchCuid } });
  }
  void history.refresh();
}

const paid = usePaidAction<
  Request | null,
  PaidEstimateAnswer,
  PaaLookupShown | (Refusal & { status: string })
>({
  projectId,
  input: () => request.value,
  estimate: (value) => post<PaidEstimateAnswer>(`${api}/estimate`, value),
  run: (value, consent: CostConsent) => post(api, { ...value, ...consent }),
  onDone: (answer) => {
    if (answer.status === "ok") {
      show(answer as PaaLookupShown);
    } else if (answer.status === "daily_limit_reached") {
      limitOf.value = (answer as { dailyLimit: number }).dailyLimit;
      outcome.value = "limit";
    } else if (answer.status === "provider_error") {
      outcome.value = "failed";
    } else {
      outcome.value = "market";
    }
  },
  errorText: (error) =>
    errorData(error).code === "unknown_location_code" ||
    errorData(error).code === "unknown_language_code"
      ? t("research.shared.marketRefused")
      : undefined,
});

const scope = computed(() =>
  t(
    "research.questions.scope",
    { n: Number(clickDepth.value) },
    Number(clickDepth.value),
  ),
);
const facts = computed(() => priceFacts(paid.estimate, scope.value));
const limitReached = computed(
  () => paid.blocked && paid.blocked.kind !== "ownOrders",
);
const limitNotice = computed(() =>
  paid.blocked?.kind === "accountMonth"
    ? accountLimitText(paid.blocked, t, locale.value)
    : {
        title: t("research.shared.limit.title"),
        text: t("research.shared.limit.text"),
        help: false,
      },
);

function submit() {
  if (!request.value) return;
  outcome.value = null;
  void paid.open();
}

/* "Neu abrufen" and a stored answer that is gone: the form says what is bought. */
function fill(params: PaaLookupParams) {
  keyword.value = params.keyword;
  market.set(params.locationCode, params.languageCode);
  device.value = params.device;
  clickDepth.value = String(params.clickDepth);
}
async function renew() {
  if (!shown.value) return;
  fill(shown.value);
  await nextTick();
  submit();
}

async function openSearch(cuid: string, params?: PaaLookupParams) {
  paid.cancel();
  outcome.value = null;
  if (params) fill(params);
  loading.value = true;
  let opened: PaaLookupShown | PaaLookupExpired;
  try {
    opened = await $fetch<PaaLookupShown | PaaLookupExpired>(
      `${api}/searches/${encodeURIComponent(cuid)}`,
    );
  } catch {
    outcome.value = "open";
    return;
  } finally {
    loading.value = false;
  }
  if (opened.status === "ok") {
    show(opened);
    return;
  }
  fill(opened);
  outcome.value = "expired";
  if (!can("project.spend")) return;
  await nextTick();
  await paid.open();
}
const openEntry = (entry: ResearchSearchSummary) =>
  openSearch(entry.cuid, entry.params as PaaLookupParams);
const describeSearch = (entry: ResearchSearchSummary) => {
  const params = entry.params as PaaLookupParams;
  return {
    title: params.keyword,
    sub: [
      market.countryName(params.locationCode),
      t(`serp.device.${params.device}`),
      t("research.questions.openedCount", { n: params.clickDepth }),
    ].join(" · "),
  };
};

onMounted(async () => {
  const cuid = route.query.search;
  if (typeof cuid !== "string") return;
  await history.refresh();
  const entry = history.searches.value.find((s) => s.cuid === cuid);
  await openSearch(cuid, entry?.params as PaaLookupParams | undefined);
});

/* What the result card says about the lookup. */
const meta = computed(() => {
  const answer = shown.value;
  if (!answer) return "";
  return [
    market.countryName(answer.locationCode),
    t(`serp.device.${answer.device}`),
    t("research.questions.openedCount", { n: answer.clickDepth }),
  ].join(" · ");
});
const fetchedLine = computed(() => {
  const answer = shown.value;
  if (!answer) return "";
  const price = money.usd(answer.costUsd ?? answer.paidUsd ?? null);
  const when = t("research.questions.fetchedAt", {
    date: stampText(answer.fetchedAt, locale.value),
  });
  return price ? `${when} · ${price}` : when;
});

function pick(index: number) {
  selected.value = index;
  detailOpen.value = true;
}
const copied = ref(false);
async function copyQuestion() {
  if (!question.value) return;
  await navigator.clipboard.writeText(question.value.question);
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}
const devices = computed(() => [
  { value: "desktop", label: t("serp.device.desktop") },
  { value: "mobile", label: t("serp.device.mobile") },
]);
const depths = computed(() =>
  [0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })),
);
const safeHost = (url: string | null) => {
  try {
    return url ? new URL(url).pathname : "";
  } catch {
    return "";
  }
};
const sourceLine = (source: NonNullable<PaaLookupQuestion["source"]>) =>
  `${source.domain ?? ""}${safeHost(source.url)}`;
</script>

<template>
  <div class="flex flex-col gap-5 px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="t('research.questions.title')">
      <template #actions>
        <ResearchRecentSearches
          :searches="history.searches.value"
          :describe="describeSearch"
          @open="openEntry"
          @remove="history.remove"
        />
      </template>
    </RhPageHeader>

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
          <!-- A disabled default button keeps Enter from submitting. -->
          <AppCapabilityGate capability="project.spend">
            <template #locked
              ><button type="submit" disabled hidden
            /></template>
          </AppCapabilityGate>
          <div class="flex flex-wrap items-center gap-2.5">
            <input
              v-model="keyword"
              type="text"
              maxlength="200"
              :aria-label="t('research.questions.keyword')"
              :placeholder="t('research.questions.keyword')"
              class="h-[34px] min-w-0 flex-[1_1_260px] rounded-md border border-line bg-field px-3 text-sm text-fg placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring/50"
              data-keyword
            />
            <ResearchMarketSelect
              v-model:open="marketOpen"
              :location-code="market.locationCode.value"
              :language-code="market.languageCode.value"
              :label="market.label.value"
              @update:location-code="market.locationCode.value = $event"
              @update:language-code="market.languageCode.value = $event"
            />
            <AppFilterSelect
              :model-value="device"
              :label="t('research.keywords.track.device')"
              :options="devices"
              @update:model-value="device = $event as SerpKeywordDevice"
            />
            <AppFilterSelect
              v-model="clickDepth"
              :label="t('research.questions.opened')"
              :options="depths"
            />
            <AppCapabilityGate
              capability="project.spend"
              :label="t('research.questions.submit')"
              ><button
                type="submit"
                class="inline-flex h-[34px] cursor-pointer items-center justify-center rounded-md bg-fg px-3.5 text-sm font-medium whitespace-nowrap text-on-fg hover:bg-fg/90 disabled:cursor-default disabled:opacity-50 max-sm:w-full"
                :disabled="
                  !request || paid.phase === 'running' || !!paid.blocked
                "
                data-submit
              >
                {{ t("research.questions.submit") }}
              </button></AppCapabilityGate
            >
          </div>
          <AppPaidActionConfirm
            :action="paid"
            :title="t('research.questions.submit')"
            :subtitle="`${request?.keyword ?? ''} · ${market.label.value} · ${t(`serp.device.${device}`)}`"
            :verb="t('research.questions.verb')"
            :facts="facts"
            :up-to="false"
            :block-note="!limitReached"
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
      </ResearchNotice>
      <ResearchNotice
        v-if="outcome === 'limit'"
        tone="bad"
        :title="t('research.questions.dailyLimit.title')"
        :text="t('research.questions.dailyLimit.text', { limit: limitOf })"
      />
      <ResearchNotice
        v-if="outcome === 'failed'"
        tone="bad"
        :title="t('research.questions.failed.title')"
        :text="t('research.questions.failed.text')"
      >
        <RhButton variant="secondary" @click="submit">
          {{ t("research.questions.failed.retry") }}
        </RhButton>
      </ResearchNotice>
      <ResearchNotice
        v-if="outcome === 'market'"
        tone="bad"
        :text="t('research.shared.marketRefused')"
      />
      <ResearchNotice
        v-if="outcome === 'open'"
        tone="bad"
        :text="t('research.shared.openFailed')"
      />
      <ResearchNotice
        v-if="outcome === 'expired'"
        tone="info"
        :text="t('research.questions.expired')"
      />

      <ResearchTableSkeleton v-if="loading" />

      <ResearchStatePanel
        v-else-if="!shown"
        icon="lucide:message-circle-question"
        :title="t('research.shared.emptyTitle')"
        :text="t('research.questions.empty')"
      />

      <template v-else>
        <RhCard data-status>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <b class="font-medium text-fg">{{ shown.keyword }}</b>
            <span class="text-[13.5px] text-fg-2">{{ meta }}</span>
            <span class="ml-auto text-[13.5px] text-fg-2">{{
              fetchedLine
            }}</span>
            <AppCapabilityGate
              v-if="shown.stale"
              capability="project.spend"
              :label="t('research.questions.renew')"
              ><button
                type="button"
                class="inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md bg-raised px-[11px] text-[13px] font-medium text-fg hover:bg-btn-hover"
                data-renew
                @click="renew"
              >
                <Icon
                  name="lucide:refresh-cw"
                  class="size-3.5"
                  aria-hidden="true"
                />
                {{ t("research.questions.renew") }}
              </button></AppCapabilityGate
            >
          </div>
        </RhCard>

        <ResearchStatePanel
          v-if="shown.questions.length === 0"
          :title="t('research.questions.noQuestions.title')"
          :text="
            t('research.questions.noQuestions.text', { keyword: shown.keyword })
          "
        />

        <div
          v-else
          class="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_520px]"
        >
          <div
            class="min-w-0 overflow-hidden rounded-xl bg-card shadow-card"
            :class="detailOpen ? 'hidden xl:block' : ''"
          >
            <p
              class="border-b border-line px-5 py-3 text-[13px] font-medium text-fg-2"
            >
              {{
                t(
                  "research.questions.count",
                  { n: shown.questions.length },
                  shown.questions.length,
                )
              }}
            </p>
            <ul>
              <li
                v-for="(entry, index) in shown.questions"
                :key="entry.question"
                class="border-b border-line-soft last:border-b-0"
              >
                <button
                  type="button"
                  class="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-3 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  :class="selected === index ? 'xl:bg-hover' : ''"
                  :aria-current="selected === index ? 'true' : undefined"
                  data-question
                  @click="pick(index)"
                >
                  <span class="min-w-0">
                    <span class="block text-sm break-words text-fg">{{
                      entry.question
                    }}</span>
                    <span
                      v-if="entry.source"
                      class="block font-mono text-[12.5px] break-all text-fg-2"
                      >{{ sourceLine(entry.source) }}</span
                    >
                    <span
                      v-else
                      class="block font-mono text-[12.5px] text-fg-3"
                      >{{ t("research.questions.notOpened") }}</span
                    >
                  </span>
                  <RhChip v-if="entry.ownSource" tone="blue">{{
                    t("research.questions.own")
                  }}</RhChip>
                </button>
              </li>
            </ul>
          </div>

          <div
            v-if="question"
            class="min-w-0"
            :class="detailOpen ? '' : 'hidden xl:block'"
          >
            <button
              type="button"
              class="mb-3 flex cursor-pointer items-center gap-1 text-sm text-fg-2 hover:text-fg xl:hidden"
              @click="detailOpen = false"
            >
              <Icon
                name="lucide:chevron-left"
                class="size-4"
                aria-hidden="true"
              />
              {{ t("research.questions.title") }}
            </button>
            <RhCard data-detail>
              <h2 class="text-[19px] font-medium break-words text-fg">
                {{ question.question }}
              </h2>
              <p
                v-if="question.answer"
                class="mt-2.5 text-[14.5px] leading-relaxed text-fg"
              >
                {{ question.answer }}
              </p>
              <p v-else class="mt-2.5 text-sm text-fg-3">
                {{ t("research.questions.notOpened") }}
              </p>

              <template v-if="question.source">
                <h3 class="mt-5 mb-2 text-[13px] font-medium text-fg-2">
                  {{ t("research.questions.answerFrom") }}
                </h3>
                <div class="rounded-lg bg-raised px-4 py-3">
                  <p
                    class="flex flex-wrap items-center gap-2 text-sm font-medium text-fg"
                  >
                    {{ question.source.domain }}
                    <RhChip v-if="question.ownSource" tone="blue">{{
                      t("research.questions.own")
                    }}</RhChip>
                  </p>
                  <p
                    v-if="question.source.title"
                    class="mt-0.5 text-[13px] text-fg-2"
                  >
                    {{ question.source.title }}
                  </p>
                  <p class="font-mono text-[12.5px] break-all text-fg-2">
                    {{ sourceLine(question.source) }}
                  </p>
                </div>
              </template>

              <template v-if="question.otherSources.length">
                <h3 class="mt-5 mb-2 text-[13px] font-medium text-fg-2">
                  {{ t("research.questions.moreSources") }}
                </h3>
                <div
                  v-for="other in question.otherSources"
                  :key="other.url ?? other.domain ?? ''"
                  class="mb-2 rounded-lg bg-raised px-4 py-2.5"
                >
                  <p class="text-sm font-medium text-fg">{{ other.domain }}</p>
                  <p class="font-mono text-[12.5px] break-all text-fg-2">
                    {{ sourceLine(other) }}
                  </p>
                </div>
              </template>

              <div class="mt-5 flex flex-wrap items-center gap-2">
                <RhButton variant="secondary" data-copy @click="copyQuestion">
                  <Icon
                    name="lucide:copy"
                    class="size-3.5"
                    aria-hidden="true"
                  />
                  {{ t("research.questions.copy") }}
                </RhButton>
                <RhButton
                  v-if="question.source?.url"
                  variant="secondary"
                  :href="question.source.url"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon
                    name="lucide:arrow-up-right"
                    class="size-3.5"
                    aria-hidden="true"
                  />
                  {{ t("research.questions.openPage") }}
                </RhButton>
              </div>
            </RhCard>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>
