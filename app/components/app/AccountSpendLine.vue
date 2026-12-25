<script setup lang="ts">
/* The owner's monthly spend cap this month. Renders nothing without a cap. The
   cap and the spend always show; planned and free only with visible amounts.
   The reason a cap stops new orders comes from the server (`reason`), the same
   one the notice under the table reads. */
import { accountCapText } from "~/utils/account-limit";
import type { AccountSpendState } from "~~/shared/utils/account-tracking";

const props = defineProps<{ spend?: AccountSpendState | null }>();

const { t, locale } = useI18n();
const { usd } = useMoney();

const text = computed(() => {
  const spend = props.spend;
  if (!spend) return null;
  const amounts = { spent: usd(spend.spentUsd), limit: usd(spend.limitUsd) };
  const state =
    spend.plannedUsd === null || spend.freeUsd === null
      ? t("account.costs.accountSpendHidden", amounts)
      : t("account.costs.accountSpend", {
          ...amounts,
          planned: usd(spend.plannedUsd),
          free: usd(spend.freeUsd),
        });
  if (!spend.reason) return state;
  return `${state}. ${accountCapText(spend.reason, t, locale.value).sentence}`;
});
</script>

<template>
  <p
    v-if="text"
    aria-live="polite"
    :class="spend?.reason ? 'text-red' : 'text-fg-2'"
  >
    {{ text }}
  </p>
</template>
