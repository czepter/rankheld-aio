<script setup lang="ts">
/* How much of the owner's weekly measurement quota is planned. Renders nothing
   for an account without a quota. */
import type { MeasurementQuota } from "~~/shared/utils/measurement-quota";

const props = defineProps<{ quota?: MeasurementQuota | null }>();

const { t, locale } = useI18n();

const text = computed(() => {
  if (!props.quota) return null;
  const format = new Intl.NumberFormat(locale.value);
  return t("quota.state", {
    used: format.format(props.quota.used),
    limit: format.format(props.quota.limit),
  });
});
</script>

<template>
  <p
    v-if="quota && text"
    aria-live="polite"
    :class="quota.used > quota.limit ? 'text-red' : 'text-fg-2'"
  >
    {{ text }}
  </p>
</template>
