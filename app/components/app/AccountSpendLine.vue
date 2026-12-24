<script setup lang="ts">
/* The owner's monthly spend cap this month. Renders nothing without a cap. The
   cap and the spend always show; planned and free only with visible amounts. */
import type { AccountSpendState } from "~~/shared/utils/account-tracking";
import { formatUtcDay } from "~~/shared/utils/money";

const props = defineProps<{ spend?: AccountSpendState | null }>();

const { t, locale } = useI18n();
const { usd } = useMoney();

const text = computed(() => {
  const spend = props.spend;
  if (!spend) return null;
  const resume = !spend.freeUsedUp
    ? null
    : spend.resumesOn
      ? t("cost.limit.accountFrom", {
          date: formatUtcDay(spend.resumesOn, locale.value),
        })
      : t("cost.limit.accountHelp");
  const amounts = { spent: usd(spend.spentUsd), limit: usd(spend.limitUsd) };
  if (spend.plannedUsd === null || spend.freeUsd === null) {
    const state = t("account.costs.accountSpendHidden", amounts);
    return resume
      ? `${state}. ${t("cost.limit.accountTitle")} ${resume}`
      : state;
  }
  const state = t("account.costs.accountSpend", {
    ...amounts,
    planned: usd(spend.plannedUsd),
    free: usd(spend.freeUsd),
  });
  return resume ? `${state}. ${resume}` : state;
});
</script>

<template>
  <p
    v-if="text"
    aria-live="polite"
    :class="spend?.freeUsedUp ? 'text-red' : 'text-fg-2'"
  >
    {{ text }}
  </p>
</template>
