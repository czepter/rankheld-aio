<script setup lang="ts">
/*
 * "Keywords tracken" for keywords from research: market, device, frequency and
 * the cost bar, which is the dialog's only way to start tracking.
 */
import { computed, nextTick, ref, watch } from "vue";

import AppPaidActionConfirm from "~/components/app/PaidActionConfirm.vue";
import { usePaidAction, type PaidAction } from "~/composables/usePaidAction";
import type { AddCostEstimate } from "~~/shared/utils/serp-cost-estimate";
import type { CostEstimate, ShownAmounts } from "~~/shared/utils/cost-estimate";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import { SYSTEM_TRACKING_DEFAULTS } from "~/utils/account-tracking";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type { CreateTrackedKeywordsResponse } from "~~/shared/types/serp-rankings";

type AddAnswer = AddCostEstimate & {
  estimate: ShownAmounts<CostEstimate>;
};

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  projectId: string;
  keywords: string[];
  locationCode: number | null;
  languageCode: string | null;
  /** "2 Keywords aus der Recherche" */
  subtitle: string;
}>();
const emit = defineEmits<{ tracked: [keywords: string[]] }>();

const { t } = useI18n();
const money = useMoney();
const base = `/api/projects/${encodeURIComponent(props.projectId)}`;

const location = ref<number | null>(props.locationCode);
const language = ref<string | null>(props.languageCode);
/* Null until picked: the server then resolves account and system default. */
const device = ref<SerpKeywordDevice | null>(null);
const frequency = ref<SerpFetchFrequency | null>(null);
const { data: accountTracking } = useAccountTracking();
const shownDevice = computed(
  () =>
    device.value ??
    accountTracking.value?.defaults.device ??
    SYSTEM_TRACKING_DEFAULTS.device,
);
const shownFrequency = computed(
  () =>
    frequency.value ??
    accountTracking.value?.defaults.fetchFrequency ??
    SYSTEM_TRACKING_DEFAULTS.fetchFrequency,
);
const quote = ref<AddAnswer | null>(null);

const input = () => ({
  keywords: props.keywords,
  ...(device.value === null ? {} : { device: device.value }),
  ...(frequency.value === null ? {} : { fetchFrequency: frequency.value }),
  ...(location.value === null ? {} : { locationCode: location.value }),
  ...(language.value === null ? {} : { languageCode: language.value }),
});

/* What one start costs at most; the bar shows the price per month. */
let startMaxUsd: number | null = null;
const nothingNew = Symbol("nothingNew");

const paid = usePaidAction({
  projectId: props.projectId,
  input,
  estimate: async (body) => {
    const answer = await $fetch<AddAnswer>(`${base}/serp-cost-estimate`, {
      method: "POST",
      body: { action: "add", ...body },
    });
    /* A free answer runs without a bar: tracking must not start by itself. */
    if (answer.newKeywords === 0) throw nothingNew;
    quote.value = answer;
    startMaxUsd = answer.estimate.maxUsd;
    const visible = startMaxUsd !== null;
    return {
      expectedUsd: visible ? answer.monthly.typicalUsd : null,
      maxUsd: visible ? answer.monthly.worstCaseUsd : null,
      units: answer.estimate.units,
      assumptions: [],
      blocked: answer.budget?.exceeds === true,
    };
  },
  run: (body, consent) =>
    $fetch<CreateTrackedKeywordsResponse>(`${base}/tracked-keywords`, {
      method: "POST",
      body: {
        ...body,
        ...(consent.maxCostUsd === undefined || startMaxUsd === null
          ? consent
          : { maxCostUsd: startMaxUsd }),
      },
    }),
  onDone: () => {
    const keywords = [...props.keywords];
    open.value = false;
    emit("tracked", keywords);
  },
  errorText: (error) =>
    error === nothingNew ? t("research.keywords.track.nothingNew") : undefined,
});

/* The price is asked as soon as the dialog shows, and again after a change.
   The action closes its bar on a change first, hence the tick. */
watch(
  () => [open.value, JSON.stringify(input())] as const,
  async ([isOpen]) => {
    if (!isOpen) {
      paid.cancel();
      return;
    }
    await nextTick();
    await paid.open();
  },
  { immediate: true },
);
watch(open, (isOpen) => {
  if (!isOpen) return;
  location.value = props.locationCode;
  language.value = props.languageCode;
});

const action = computed<PaidAction>(() => ({
  phase: paid.phase,
  estimate: paid.estimate,
  priceChange: paid.priceChange,
  error: paid.error,
  blocked: paid.blocked,
  limit: paid.limit,
  warning: paid.warning,
  open: paid.open,
  confirm: paid.confirm,
  cancel: () => {
    if (paid.cancel()) open.value = false;
  },
}));

const rows = computed(() => {
  const monthly = quote.value?.monthly;
  if (!monthly || quote.value?.estimate.maxUsd === null) return undefined;
  return [
    money.row(
      t("research.keywords.track.perMonth"),
      monthly.typicalUsd,
      quote.value?.estimate.units,
    ),
    money.row(
      t("research.keywords.track.atMost"),
      monthly.worstCaseUsd,
      quote.value?.estimate.units,
      { max: true },
    ),
  ];
});

const devices = computed(() => [
  { value: "desktop", label: t("serp.device.desktop") },
  { value: "mobile", label: t("serp.device.mobile") },
]);
const frequencies = computed(() =>
  [...SERP_FETCH_FREQUENCIES].reverse().map((value) => ({
    value,
    label: t(`serp.keywordsPage.frequencyLabels.${value}`),
  })),
);
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-h-[90vh] max-w-md overflow-y-auto">
      <DialogHeader>
        <DialogTitle class="font-serif text-[21px] font-normal">{{
          $t("research.keywords.track.title")
        }}</DialogTitle>
        <DialogDescription>{{ subtitle }}</DialogDescription>
      </DialogHeader>
      <div>
        <p class="mb-1.5 text-[13px] font-medium text-fg-2">
          {{ $t("research.keywords.track.keywords") }}
        </p>
        <ul
          class="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto rounded-md border border-line bg-field p-1.5"
        >
          <li v-for="keyword in keywords" :key="keyword">
            <RhChip>{{ keyword }}</RhChip>
          </li>
        </ul>
      </div>
      <div>
        <p class="mb-1.5 text-[13px] font-medium text-fg-2">
          {{ $t("research.keywords.market") }}
        </p>
        <AppMarketSelect
          v-model:location-code="location"
          v-model:language-code="language"
          :label="$t('research.keywords.market')"
        />
      </div>
      <div>
        <p class="mb-1.5 text-[13px] font-medium text-fg-2">
          {{ $t("research.keywords.track.device") }}
        </p>
        <RhSegmented
          :model-value="shownDevice"
          :options="devices"
          :label="$t('research.keywords.track.device')"
          @update:model-value="
            (value: string) => (device = value as SerpKeywordDevice)
          "
        />
      </div>
      <div>
        <p class="mb-1.5 text-[13px] font-medium text-fg-2">
          {{ $t("research.keywords.track.frequency") }}
        </p>
        <RhSegmented
          :model-value="shownFrequency"
          :options="frequencies"
          :label="$t('research.keywords.track.frequency')"
          @update:model-value="
            (value: string) => (frequency = value as SerpFetchFrequency)
          "
        />
      </div>
      <AppPaidActionConfirm
        :action="action"
        layout="stacked"
        :title="$t('research.keywords.track.confirmTitle')"
        :verb="$t('research.keywords.track.verb')"
        :rows="rows"
        up-to
      >
        <AppBudgetExceededNotice
          v-if="quote?.budget?.exceeds"
          :limit-usd="quote.budget.limitUsd"
          :forecast-after-usd="quote.budget.forecastAfterUsd"
        />
      </AppPaidActionConfirm>
    </DialogContent>
  </Dialog>
</template>
