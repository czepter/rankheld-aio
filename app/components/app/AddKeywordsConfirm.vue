<script setup lang="ts">
/* The confirm bar of adding tracked keywords (first measurement, then monthly). */
import type { AddKeywordsPaid } from "~/composables/useAddKeywordsPaid";

defineProps<{
  add: AddKeywordsPaid;
  /** Show the limit note also while the bar is closed. */
  blockNote?: boolean;
}>();
</script>

<template>
  <AppPaidActionConfirm
    :action="add.paid"
    :title="$t('cost.add.title')"
    :subtitle="add.alreadyTracked"
    :verb="$t('cost.add.verb')"
    :failed-text="$t('cost.add.failed')"
    :confirm-disabled="add.budget?.exceeds"
    :rows="add.rows"
    :foot-rows="add.footRows"
    layout="stacked"
    :block-note="blockNote"
  >
    <p
      v-if="add.quote && add.quote.response.operatorKeywords > 0"
      class="mt-2 text-[12.5px] text-fg-3"
    >
      {{
        $t(
          "costEstimate.operatorNote",
          { count: add.quote.response.operatorKeywords },
          add.quote.response.operatorKeywords,
        )
      }}
    </p>
    <AppBudgetExceededNotice
      v-if="add.budget?.exceeds"
      class="mt-2.5"
      :limit-usd="add.budget.limitUsd"
      :forecast-after-usd="add.budget.forecastAfterUsd"
    />
  </AppPaidActionConfirm>
</template>
