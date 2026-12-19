<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { buildScoreRows } from "~~/shared/utils/page-comparison-rows-overview";

const props = defineProps<{ cmp: PageComparisonDto }>();

const { t } = useI18n();
const rows = computed(() => buildScoreRows(props.cmp, t));
const cols = computed(() => (props.cmp.pages.length === 3 ? 3 : 2));
</script>

<template>
  <AppPageComparisonCard
    id="score"
    :title="$t('pageComparison.sections.score')"
  >
    <AppPageComparisonRow
      v-for="row in rows"
      :key="row.key"
      :row="row"
      :cols="cols"
    />
  </AppPageComparisonCard>
</template>
