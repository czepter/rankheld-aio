<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { buildContentRows } from "~~/shared/utils/page-comparison-rows-overview";

const props = defineProps<{ cmp: PageComparisonDto }>();

const { t, locale } = useI18n();
const rows = computed(() => buildContentRows(props.cmp, t, locale.value));
const cols = computed(() => (props.cmp.pages.length === 3 ? 3 : 2));
</script>

<template>
  <AppPageComparisonCard
    id="inhalt"
    :title="$t('pageComparison.sections.content')"
  >
    <AppPageComparisonRow
      v-for="row in rows"
      :key="row.key"
      :row="row"
      :cols="cols"
    />
  </AppPageComparisonCard>
</template>
