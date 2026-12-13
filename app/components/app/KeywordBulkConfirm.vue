<script setup lang="ts">
/* The confirm step of the bulk actions that raise the monthly cost. It opens as
   soon as it is shown; a change that costs no more runs without a step. */
import { computed, onMounted, watch } from "vue";

import { usePaidAction, type PaidEstimate } from "~/composables/usePaidAction";
import {
  budgetExceededFromError,
  isBudgetRefusal,
} from "~/utils/account-tracking";
import { addedMeasurements, type BulkChange } from "~/utils/bulk-change";
import type { ShownBulkCostEstimate } from "~~/shared/utils/serp-cost-estimate";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

const props = defineProps<{
  projectId: string;
  change: BulkChange;
  /** The selected rows, for the units shown when amounts are hidden. */
  rows: { active: boolean; fetchFrequency: SerpFetchFrequency }[];
  /** Writes the change itself, instead of the bulk routes. */
  apply?: () => Promise<unknown>;
}>();

const emit = defineEmits<{
  done: [updated: number, change: BulkChange];
  closed: [];
}>();

const { t } = useI18n();
const localePath = useLocalePath();
const { usd, count } = useMoney();
const base = `/api/projects/${encodeURIComponent(props.projectId)}`;

type Quote = PaidEstimate & { response: ShownBulkCostEstimate };

const paid = usePaidAction({
  projectId: props.projectId,
  scheduleOnly: true,
  input: () => props.change,
  estimate: async (change): Promise<Quote> => {
    const response = await $fetch<ShownBulkCostEstimate>(
      `${base}/serp-cost-estimate`,
      { method: "POST", body: { action: "bulk", ...change } },
    );
    return { ...response.estimate, response };
  },
  run: async (change) => {
    if (props.apply) {
      await props.apply();
      return { updated: change.ids.length };
    }
    return $fetch<{ updated: number }>(
      `${base}/tracked-keywords/${change.fetchFrequency ? "bulk-frequency" : "bulk-active"}`,
      { method: "POST", body: change },
    );
  },
  onDone: (result) => emit("done", result.updated, props.change),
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

onMounted(() => void paid.open());
watch(
  () => paid.phase,
  (phase) => {
    if (phase === "closed") emit("closed");
  },
);

const TITLES = {
  high: "cost.bulk.toHigh",
  medium: "cost.bulk.toMedium",
  low: "cost.bulk.toLow",
} as const;
const title = computed(() =>
  t(
    props.change.fetchFrequency
      ? TITLES[props.change.fetchFrequency]
      : "cost.bulk.reactivate",
  ),
);

const quote = computed(() => paid.estimate as Quote | null);
const budget = computed(() => quote.value?.response.budget ?? null);

const rows = computed(() => {
  const current = quote.value;
  if (!current) return undefined;
  const matched = current.response.matched;
  if (current.expectedUsd === null) {
    const added = addedMeasurements(props.rows, props.change);
    return [
      {
        label: t("cost.bulk.monthly"),
        value: t("cost.bulk.rise", { amount: count(added) }),
        note: t("cost.unitWord", added),
      },
    ];
  }
  const lines = [
    {
      label: t("cost.bulk.monthly"),
      value: t("cost.bulk.rise", { amount: usd(current.expectedUsd) }),
      note: t("cost.bulk.keywords", { count: matched }, matched),
    },
  ];
  if (budget.value) {
    lines.push({
      label: t("cost.bulk.forecastAfter"),
      value: usd(budget.value.forecastAfterUsd)!,
      note: t("cost.bulk.ofPlanned", { amount: usd(budget.value.limitUsd) }),
    });
  }
  return lines;
});
</script>

<template>
  <AppPaidActionConfirm
    :action="paid"
    :title="title"
    :verb="title"
    layout="stacked"
    :rows="rows"
    :chips="[]"
    :confirm-text="t('cost.bulk.confirm')"
    :failed-text="t('cost.bulk.failed')"
    :confirm-disabled="budget?.exceeds"
  >
    <p
      v-if="budget?.exceeds"
      role="alert"
      class="mt-2.5 rounded-md bg-amber-bg px-3.5 py-3 text-[13.5px] text-fg-2"
    >
      {{ t("cost.bulk.over") }}
      <NuxtLink
        :to="localePath('/account/costs')"
        class="font-medium underline underline-offset-2"
      >
        {{ t("costEstimate.budgetLink") }}
      </NuxtLink>
    </p>
  </AppPaidActionConfirm>
</template>
