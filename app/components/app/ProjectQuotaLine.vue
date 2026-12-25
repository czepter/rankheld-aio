<script setup lang="ts">
/* The quota state of a project's owner. It reads the forecast's cache entry, so
   `refreshNuxtData(serpCostForecastKey(id))` updates it after a write. */
const props = defineProps<{ projectId: string }>();

const { data: forecast } = useSerpCostForecast(props.projectId);
</script>

<template>
  <AppMeasurementQuotaLine :quota="forecast?.quota" />
</template>
