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
  <div v-if="visible || forecast?.quota" class="space-y-2">
    <p
      v-if="visible && forecast"
      class="rounded-md border border-line bg-raised px-3 py-2 text-xs text-fg-2"
    >
      <span v-if="forecast.total === null" class="font-medium text-fg">
        {{ $t("costEstimate.forecastUnits", { count: forecast.monthlyUnits }) }}
      </span>
      <span v-else class="font-medium text-fg">
        {{
          $t("costEstimate.forecast", {
            worst: formatUsdEstimate(forecast.total.worstCaseUsd, locale),
            typical: formatUsdEstimate(forecast.total.typicalUsd, locale),
          })
        }}
      </span>
    </p>
    <AppMeasurementQuotaLine
      :quota="forecast?.quota"
      class="rounded-md border border-line bg-raised px-3 py-2 text-xs"
    />
  </div>
</template>
