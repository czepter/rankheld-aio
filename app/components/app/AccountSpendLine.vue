<script setup lang="ts">
/* The owner's monthly spend cap this month. Renders nothing without a cap, and
   with hidden amounts only once it is used up. */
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
  if (spend.limitUsd === null) {
    return resume && `${t("cost.limit.accountTitle")} ${resume}`;
  }
  const state = t("account.costs.accountSpend", {
    spent: usd(spend.spentUsd),
    limit: usd(spend.limitUsd),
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
