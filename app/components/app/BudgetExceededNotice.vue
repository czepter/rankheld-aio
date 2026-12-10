<script setup lang="ts">
import { formatUsdEstimate } from "~~/shared/utils/serp-cost-estimate";

defineProps<{ limitUsd: number; forecastAfterUsd: number }>();

const { locale } = useI18n();
const localePath = useLocalePath();
const usd = (value: number) => formatUsdEstimate(value, locale.value);
</script>

<template>
  <p role="alert" class="text-xs text-destructive">
    {{
      $t("costEstimate.budgetExceeded", {
        limit: usd(limitUsd),
        after: usd(forecastAfterUsd),
      })
    }}
    <NuxtLink
      :to="localePath('/account/costs')"
      class="font-medium underline underline-offset-2"
    >
      {{ $t("costEstimate.budgetLink") }}
    </NuxtLink>
  </p>
</template>
