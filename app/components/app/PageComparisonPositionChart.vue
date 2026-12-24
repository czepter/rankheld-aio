<script setup lang="ts">
import type { ComparisonPositionHistoryDto } from "~~/shared/types/page-comparison";
import { weeklyPositionSeries } from "~/utils/page-comparison-positions";

const props = defineProps<{
  history: ComparisonPositionHistoryDto | null;
  state: "loading" | "ready" | "failed";
  /** The compared pages, for the names of the lines. */
  pages: { slot: number; domain: string }[];
}>();

defineEmits<{ retry: [] }>();

const { t, locale } = useI18n();
const chart = computed(() =>
  props.history
    ? weeklyPositionSeries(
        props.history,
        props.pages,
        t("pageComparison.youLower"),
      )
    : null,
);
</script>

<template>
  <AppPageComparisonCard
    v-if="state !== 'ready' || chart?.startDate"
    id="position"
    :title="$t('pageComparison.sections.position')"
  >
    <AppDetailState v-if="state === 'loading'" kind="loading" compact />
    <AppDetailState
      v-else-if="state === 'failed' || !chart"
      kind="error"
      compact
      @retry="$emit('retry')"
    />
    <div v-else class="py-3">
      <RhLineChart
        :start-date="chart.startDate"
        :end-date="chart.endDate"
        :series="chart.series"
        :summary="chart.summary"
        :locale="locale"
        :height="200"
        axis="position"
        inverted
      />
    </div>
  </AppPageComparisonCard>
</template>
