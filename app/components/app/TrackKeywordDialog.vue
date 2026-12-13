<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";

import {
  usePaidAction,
  type CostConsent,
  type PaidEstimate,
} from "~/composables/usePaidAction";
import type { CreateTrackedKeywordsResponse } from "~~/shared/types/serp-rankings";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import {
  budgetExceededFromError,
  isBudgetRefusal,
  SYSTEM_TRACKING_DEFAULTS,
} from "~/utils/account-tracking";
import {
  measurementsPerMonth,
  type ShownAddCostEstimate,
} from "~~/shared/utils/serp-cost-estimate";

const props = defineProps<{
  projectId: string;
  /** Opens the dialog when it appears or turns true. Tracks nothing. */
  defaultOpen?: boolean;
  /** Prefills the list when the dialog opens. */
  initialKeywords?: string[];
  triggerLabel?: string;
  triggerVariant?: "default" | "secondary";
  /** For a caller with its own button: open it with `default-open`. */
  hideTrigger?: boolean;
  /** The market of a search; without it the project's default. */
  initialLocationCode?: number;
  initialLanguageCode?: string;
}>();
const emit = defineEmits<{ tracked: []; defaultOpened: [] }>();

const { t } = useI18n();
const { $toast } = useNuxtApp();
const { usd, usdMax, count } = useMoney();
const base = `/api/projects/${encodeURIComponent(props.projectId)}`;

const open = ref(false);
const keywordsInput = ref("");
// Null until the user picks: an unset value is left out of the request, so the
// server resolves it (account default, then system default).
const device = ref<SerpKeywordDevice | null>(null);
const fetchFrequency = ref<SerpFetchFrequency | null>(null);
watch(open, (isOpen) => {
  if (isOpen && props.initialKeywords?.length) {
    keywordsInput.value = props.initialKeywords.join("\n");
  }
  if (isOpen && props.initialLocationCode && props.initialLanguageCode) {
    locationCode.value = props.initialLocationCode;
    languageCode.value = props.initialLanguageCode;
  }
});
const errorMessage = ref<string | null>(null);

/* Registered before the await below. */
function openByDefault() {
  if (!props.defaultOpen) return;
  open.value = true;
  emit("defaultOpened");
}
onMounted(openByDefault);
watch(() => props.defaultOpen, openByDefault);
const locationCode = ref<number | null>(null);
const languageCode = ref<string | null>(null);

// What the selects show while nothing is picked: what the server will use.
const { data: accountTracking } = useAccountTracking();
const shownDevice = computed(
  () =>
    device.value ??
    accountTracking.value?.defaults.device ??
    SYSTEM_TRACKING_DEFAULTS.device,
);
const shownFrequency = computed(
  () =>
    fetchFrequency.value ??
    accountTracking.value?.defaults.fetchFrequency ??
    SYSTEM_TRACKING_DEFAULTS.fetchFrequency,
);
const serpDefaultsHeaders = import.meta.server
  ? useRequestHeaders(["cookie"])
  : undefined;
const { data: serpDefaults } = await useAsyncData(
  `serp-defaults:${props.projectId}`,
  () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(`/api/projects/${encodeURIComponent(props.projectId)}/serp-defaults`, {
      headers: serpDefaultsHeaders,
    }),
);
watch(
  serpDefaults,
  (defaults) => {
    if (!defaults) return;
    locationCode.value = defaults.defaultSerpLocationCode;
    languageCode.value = defaults.defaultSerpLanguageCode;
  },
  { immediate: true },
);

const parsedKeywords = computed(() =>
  keywordsInput.value
    .split(/[\n,]/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0),
);

// Same cap as POST tracked-keywords, which keeps only the first 500. The
// estimate describes what would actually be created.
const MAX_KEYWORDS_PER_REQUEST = 500;

type AddBody = {
  keywords: string[];
  device?: SerpKeywordDevice;
  fetchFrequency?: SerpFetchFrequency;
  locationCode?: number;
  languageCode?: string;
};

const addBody = (): AddBody => ({
  keywords: parsedKeywords.value.slice(0, MAX_KEYWORDS_PER_REQUEST),
  device: device.value ?? undefined,
  fetchFrequency: fetchFrequency.value ?? undefined,
  locationCode: locationCode.value ?? undefined,
  languageCode: languageCode.value ?? undefined,
});

type Quote = PaidEstimate & { response: ShownAddCostEstimate };

const paid = usePaidAction({
  projectId: props.projectId,
  input: addBody,
  estimate: async (body): Promise<Quote> => {
    const response = await $fetch<ShownAddCostEstimate>(
      `${base}/serp-cost-estimate`,
      { method: "POST", body: { action: "add", ...body } },
    );
    return { ...response.estimate, response };
  },
  run: (body, consent: CostConsent) =>
    $fetch<CreateTrackedKeywordsResponse>(`${base}/tracked-keywords`, {
      method: "POST",
      body: { ...body, ...consent },
    }),
  onDone: (result, { free }) => {
    if (free && result.created > 0) {
      $toast.success(
        t("cost.add.free", { count: result.created }, result.created),
      );
    }
    keywordsInput.value = "";
    open.value = false;
    emit("tracked");
  },
  errorText: (error) => {
    if (!isBudgetRefusal(error)) return undefined;
    const facts = budgetExceededFromError(error);
    return facts
      ? t("costEstimate.budgetExceeded", {
          limit: usd(facts.limitUsd),
          after: usd(facts.forecastAfterUsd),
        })
      : t("cost.add.overBudgetHidden");
  },
});

watch(open, (isOpen) => {
  if (!isOpen) paid.cancel();
});

function next() {
  if (parsedKeywords.value.length === 0) {
    errorMessage.value = t("serp.trackDialog.errorEmpty");
    return;
  }
  errorMessage.value = null;
  return paid.open();
}

const quote = computed(() => paid.estimate as Quote | null);
const budget = computed(() => quote.value?.response.budget ?? null);
const { data: spend } = useProjectSpend(props.projectId);

/** "Erste Messung, üblich", "höchstens" and "Danach im Monat". */
const rows = computed(() => {
  const current = quote.value;
  if (!current) return undefined;
  const added = current.response.newKeywords;
  if (current.expectedUsd === null || current.response.monthly === null) {
    const retries = Number(
      current.assumptions?.find((entry) => entry.key === "retries")?.params
        ?.count ?? 0,
    );
    const monthly = Math.round(
      added * measurementsPerMonth(shownFrequency.value),
    );
    const units = (label: string, value: number, about = false) => ({
      label: t(label),
      value: about
        ? t("cost.add.about", { amount: count(value) })
        : count(value)!,
      note: t("cost.unitWord", value),
    });
    return [
      units("cost.add.usual", added),
      units("cost.add.atMost", added * (1 + retries)),
      units("cost.add.monthly", monthly, true),
    ];
  }
  return [
    { label: t("cost.add.usual"), value: usd(current.expectedUsd)! },
    { label: t("cost.add.atMost"), value: usdMax(current.maxUsd)! },
    {
      label: t("cost.add.monthly"),
      value: t("cost.add.about", {
        amount: usd(current.response.monthly.typicalUsd),
      }),
    },
  ];
});

/** The planned budget and the operator's limit, when there are any. */
const footRows = computed(() => {
  const lines: { label: string; value: string; note?: string }[] = [];
  if (quote.value?.expectedUsd === null) return lines;
  if (budget.value) {
    lines.push({
      label: t("cost.add.planned"),
      value: t("cost.add.forecastAfter", {
        amount: usd(budget.value.forecastAfterUsd),
      }),
      note: t("cost.add.ofBudget", { amount: usd(budget.value.limitUsd) }),
    });
  }
  const now = spend.value;
  if (now && now.monthSpentUsd !== null && now.monthLimitUsd !== null) {
    lines.push({
      label: t("cost.add.operator"),
      value: usd(now.monthSpentUsd)!,
      note: t("cost.add.ofSpent", { amount: usd(now.monthLimitUsd) }),
    });
  }
  return lines;
});

const alreadyTracked = computed(() => {
  const response = quote.value?.response;
  return response && response.alreadyTracked > 0
    ? t("costEstimate.alreadyTracked", {
        new: response.newKeywords,
        tracked: response.alreadyTracked,
      })
    : undefined;
});
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger v-if="!hideTrigger" as-child>
      <Button :variant="triggerVariant">{{
        triggerLabel ?? $t("serp.rankings.addKeyword")
      }}</Button>
    </DialogTrigger>
    <DialogContent class="max-h-[90dvh] max-w-md overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{{ $t("serp.trackDialog.title") }}</DialogTitle>
      </DialogHeader>
      <textarea
        v-model="keywordsInput"
        rows="5"
        :placeholder="$t('serp.trackDialog.keywordPlaceholder')"
        :aria-label="$t('serp.trackDialog.keywordLabel')"
        class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm"
      />
      <Select
        :model-value="shownDevice"
        @update:model-value="
          (v) => {
            device = v as SerpKeywordDevice;
          }
        "
      >
        <SelectTrigger
          class="w-full"
          :aria-label="$t('serp.trackDialog.deviceLabel')"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="desktop">{{
            $t("serp.device.desktop")
          }}</SelectItem>
          <SelectItem value="mobile">{{ $t("serp.device.mobile") }}</SelectItem>
        </SelectContent>
      </Select>
      <Select
        :model-value="shownFrequency"
        @update:model-value="
          (v) => {
            fetchFrequency = v as SerpFetchFrequency;
          }
        "
      >
        <SelectTrigger
          class="w-full"
          :aria-label="$t('serp.trackDialog.frequencyLabel')"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="tier in SERP_FETCH_FREQUENCIES"
            :key="tier"
            :value="tier"
          >
            {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
          </SelectItem>
        </SelectContent>
      </Select>
      <AppSerpLocationPicker
        v-model:location-code="locationCode"
        v-model:language-code="languageCode"
      />
      <p v-if="errorMessage" role="alert" class="text-xs text-destructive">
        {{ errorMessage }}
      </p>
      <AppPaidActionConfirm
        :action="paid"
        :title="$t('cost.add.title')"
        :subtitle="alreadyTracked"
        :verb="$t('cost.add.verb')"
        :failed-text="$t('cost.add.failed')"
        :confirm-disabled="budget?.exceeds"
        :rows="rows"
        :foot-rows="footRows"
        layout="stacked"
        block-note
      >
        <p
          v-if="quote && quote.response.operatorKeywords > 0"
          class="mt-2 text-[12.5px] text-fg-3"
        >
          {{
            $t(
              "costEstimate.operatorNote",
              { count: quote.response.operatorKeywords },
              quote.response.operatorKeywords,
            )
          }}
        </p>
        <AppBudgetExceededNotice
          v-if="budget?.exceeds"
          class="mt-2.5"
          :limit-usd="budget.limitUsd"
          :forecast-after-usd="budget.forecastAfterUsd"
        />
      </AppPaidActionConfirm>
      <DialogFooter v-if="paid.phase === 'closed'">
        <Button variant="outline" @click="open = false">{{
          $t("serp.trackDialog.cancel")
        }}</Button>
        <Button
          :disabled="parsedKeywords.length === 0 || !!paid.blocked"
          @click="next"
        >
          {{ $t("cost.add.next") }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
