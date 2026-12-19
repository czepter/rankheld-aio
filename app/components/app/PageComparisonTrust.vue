<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { buildTrustRows } from "~~/shared/utils/page-comparison-rows-details";

const props = defineProps<{ cmp: PageComparisonDto }>();

const { t, locale } = useI18n();

const cols = computed(() => props.cmp.pages.length as 2 | 3);
const rows = computed(() => buildTrustRows(props.cmp, t, locale.value));
</script>

<template>
  <AppPageComparisonCard
    id="vertrauen"
    :title="t('pageComparison.sections.trust')"
  >
    <AppPageComparisonRow
      v-for="row in rows"
      :key="row.key"
      :row="row"
      :cols="cols"
    />
  </AppPageComparisonCard>
</template>
