<script setup lang="ts">
import type { KpiChart } from "~/utils/rh-types";

/* The one chart below a KPI number: bars, else a sparkline, else a meter. */
const props = withDefaults(defineProps<KpiChart & { compact?: boolean }>(), {
  spark: undefined,
  sparkInverted: false,
  meter: undefined,
  bars: undefined,
  compact: false,
});

const kind = computed(() => {
  if (props.bars && props.bars.length > 0) return "bars";
  if (props.spark && props.spark.length > 0) return "spark";
  if (typeof props.meter === "number" && props.meter > 0) return "meter";
  return null;
});
</script>

<template>
  <RhMiniBars v-if="kind === 'bars'" :bars="bars!" />
  <RhSparkline
    v-else-if="kind === 'spark'"
    :values="spark!"
    :inverted="sparkInverted"
    :compact="compact"
  />
  <RhMeter v-else-if="kind === 'meter'" class="mt-3" :pct="meter!" />
</template>
