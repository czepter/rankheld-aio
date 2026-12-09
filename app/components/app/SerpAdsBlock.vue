<script setup lang="ts">
import type { AdsSummary } from "~/utils/serp-snapshot-insights";

/* The ads of the day, above or below the organic list where they sit. Older
   rows only know that there were ads. */
const props = defineProps<{ summary: AdsSummary }>();

const { t } = useI18n();
const label = computed(() =>
  t(
    props.summary.placement === "top"
      ? "serp.detail.snapshot.ads.top"
      : "serp.detail.snapshot.ads.bottom",
    { count: props.summary.count },
  ),
);
</script>

<template>
  <div
    class="mb-2.5 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md border border-dashed border-dash px-3 py-2 text-[13.5px] text-fg-2"
    data-ads
  >
    <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">
      <b class="font-medium text-fg">{{
        t("serp.detail.snapshot.ads.title")
      }}</b>
      ·
      <template v-if="summary.hasDetails">
        {{ label }}
        <template v-if="summary.domains.length > 0">
          · {{ summary.domains.join(", ") }}
        </template>
      </template>
      <template v-else>{{ t("serp.detail.snapshot.ads.noDetails") }}</template>
    </span>
    <RhChip v-if="summary.competitors > 0">{{
      t("serp.detail.snapshot.ads.competitors", {
        count: summary.competitors,
      })
    }}</RhChip>
  </div>
</template>
