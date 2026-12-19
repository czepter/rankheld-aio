<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import {
  buildLighthouseRows,
  lighthouseHint,
} from "~~/shared/utils/page-comparison-rows-details";

const props = defineProps<{ cmp: PageComparisonDto }>();

const { t, locale } = useI18n();

const cols = computed(() => props.cmp.pages.length as 2 | 3);
const rows = computed(() => buildLighthouseRows(props.cmp, t, locale.value));
const hint = computed(() => lighthouseHint(props.cmp, t));

/* One device is measured per analysis; the other segment stays off. */
const device = computed({
  get: () => props.cmp.device,
  set: () => {},
});
const devices = computed(() =>
  (["mobile", "desktop"] as const).map((value) => ({
    value,
    label: t(`pageComparison.lighthouse.${value}`),
    disabled: value !== props.cmp.device,
  })),
);
</script>

<template>
  <AppPageComparisonCard
    id="lighthouse"
    :title="t('pageComparison.sections.lighthouse')"
    :hint="hint ?? undefined"
  >
    <template #controls>
      <RhSegmented
        v-model="device"
        :options="devices"
        :label="t('pageComparison.sections.lighthouse')"
      />
    </template>
    <AppPageComparisonRow
      v-for="row in rows"
      :key="row.key"
      :row="row"
      :cols="cols"
    />
  </AppPageComparisonCard>
</template>
