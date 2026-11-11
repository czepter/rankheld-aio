<script setup lang="ts">
import { formatUsdEstimate } from "~~/shared/utils/serp-cost-estimate";

const props = defineProps<{ projectId: string }>();

const { locale } = useI18n();
const { data: forecast } = useSerpCostForecast(props.projectId);

const visible = computed(
  () => forecast.value !== null && forecast.value.keywords > 0,
);
</script>

<template>
  <p
    v-if="visible && forecast"
    class="rounded-md border border-border bg-secondary/40 px-3 py-2 text-xs text-muted-foreground"
  >
    <span class="font-medium text-foreground">
      {{
        $t("costEstimate.forecast", {
          worst: formatUsdEstimate(forecast.total.worstCaseUsd, locale),
          typical: formatUsdEstimate(forecast.total.typicalUsd, locale),
        })
      }}
    </span>
    ·
    {{
      $t("costEstimate.forecastDetail", {
        keywords: forecast.keywords,
        depth: forecast.depth,
        date: forecast.pricesAsOf,
      })
    }}
  </p>
</template>
