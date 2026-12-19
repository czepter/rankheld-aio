<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { buildSearchRows } from "~~/shared/utils/page-comparison-rows-overview";

const props = defineProps<{ cmp: PageComparisonDto }>();

const { t, locale } = useI18n();
const rows = computed(() => buildSearchRows(props.cmp, t, locale.value));
const cols = computed(() => (props.cmp.pages.length === 3 ? 3 : 2));
</script>

<template>
  <AppPageComparisonCard
    id="suchergebnis"
    :title="$t('pageComparison.sections.search')"
  >
    <AppPageComparisonRow
      v-for="row in rows"
      :key="row.key"
      :row="row"
      :cols="cols"
    />
  </AppPageComparisonCard>
</template>
