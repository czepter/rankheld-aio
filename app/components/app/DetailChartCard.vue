<script setup lang="ts">
import type { RhView } from "~/components/rh/RhSegToggle.vue";
import {
  chartLatestValues,
  chartTableRows,
  formatChartValue,
  hasChartValues,
  type DetailChartMetric,
} from "~/utils/detail-chart";
import { formatIsoDay } from "~/utils/detail-format";
import type { NoteMark } from "~/utils/overview-notes";
import { listDays } from "~/utils/rh-chart";

const props = withDefaults(
  defineProps<{
    metrics: DetailChartMetric[];
    startDate: string;
    endDate: string;
    marks?: NoteMark[];
    /** A failed request; the chart then claims nothing about the data. */
    error?: string | null;
    loading?: boolean;
    /** Bars lead to the page of their day. */
    selectableDays?: boolean;
    /** Said instead of the general text when there is nothing to draw. */
    emptyText?: string;
    /** The chart's own metric switch. A page hides it when its KPI tiles
     *  reach every metric. */
    metricSwitch?: boolean;
  }>(),
  {
    marks: () => [],
    error: null,
    loading: false,
    selectableDays: false,
    emptyText: undefined,
    metricSwitch: true,
  },
);

const model = defineModel<string>("metric", { required: true });

const emit = defineEmits<{ "select-day": [date: string]; retry: [] }>();

const { t, locale } = useI18n();

const view = ref<RhView>("chart");

const active = computed(
  () =>
    props.metrics.find((metric) => metric.key === model.value) ??
    props.metrics[0]!,
);

const hasData = computed(() => hasChartValues(active.value));

const rows = computed(() => chartTableRows(active.value));

const format = computed(
  () =>
    active.value.format ??
    ((value: number) => formatChartValue(value, locale.value)),
);

/* The bar chart wants every day of the axis. */
const bars = computed(() => {
  const byDate = new Map(
    (active.value.series[0]?.points ?? []).map((point) => [
      point.date,
      point.value,
    ]),
  );
  return listDays(props.startDate, props.endDate).map((date) => ({
    date,
    value: byDate.get(date) ?? null,
  }));
});

const marksByDate = computed(
  () => new Map(props.marks.map((mark) => [mark.date, mark])),
);

const summary = computed(() =>
  t("detail.chart.summary", {
    title: active.value.title,
    start: formatIsoDay(props.startDate, locale.value),
    end: formatIsoDay(props.endDate, locale.value),
    values: chartLatestValues(active.value, locale.value).join(", "),
  }),
);

const selectDay = (date: string) => {
  if (props.selectableDays) emit("select-day", date);
};
</script>

<template>
  <RhCard class="min-w-0">
    <div class="flex flex-wrap items-start gap-x-4 gap-y-3">
      <div class="min-w-0 flex-[1_1_220px]">
        <h2 class="text-[15px] font-medium text-fg">{{ active.title }}</h2>
        <p v-if="active.subtitle" class="mt-1.5 text-sm text-fg-2">
          {{ active.subtitle }}
        </p>
      </div>
      <div class="flex max-w-full flex-wrap items-center gap-3.5">
        <RhMetricSeg
          v-if="metricSwitch && metrics.length > 1"
          :model-value="active.key"
          :options="metrics"
          :label="$t('detail.chart.metric')"
          @update:model-value="model = $event"
        />
        <RhSegToggle
          v-model="view"
          :chart-label="$t('detail.chart.chartView')"
          :table-label="$t('detail.chart.tableView')"
        />
      </div>
    </div>

    <AppDetailState
      v-if="error"
      kind="error"
      :message="error"
      compact
      class="mt-3"
      @retry="emit('retry')"
    />
    <AppDetailState
      v-else-if="!hasData && loading"
      kind="loading"
      compact
      class="mt-3"
    />
    <p v-else-if="!hasData" class="mt-[22px] text-sm text-fg-2">
      {{ emptyText ?? $t("detail.chart.empty") }}
    </p>
    <template v-else-if="view === 'chart'">
      <RhBarChart
        v-if="active.kind === 'bar'"
        :key="active.key"
        class="mt-[22px]"
        :points="bars"
        :marks="marks"
        :unit="active.unit ?? active.label"
        :summary="summary"
        :selectable="selectableDays"
        :locale="locale"
        :no-data="$t('detail.common.noData')"
        @select="selectDay"
      />
      <RhLineChart
        v-else
        :key="active.key"
        class="mt-[22px]"
        :start-date="startDate"
        :end-date="endDate"
        :series="active.series"
        :inverted="active.inverted"
        :axis="active.axis ?? 'position'"
        :format="format"
        :marks="marks"
        :summary="summary"
        :locale="locale"
      />
    </template>
    <div
      v-else
      class="relative mt-3.5 max-h-[236px] overflow-auto"
      role="region"
      :aria-label="$t('detail.chart.tableLabel', { title: active.title })"
      tabindex="0"
    >
      <table class="rh-table">
        <thead>
          <tr>
            <th>{{ $t("detail.chart.day") }}</th>
            <th
              v-for="series in active.series"
              :key="series.key"
              class="text-right"
            >
              {{ series.name }}
            </th>
            <th v-if="marks.length > 0">{{ $t("detail.chart.note") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.date">
            <td>{{ formatIsoDay(row.date, locale) }}</td>
            <td
              v-for="(value, column) in row.values"
              :key="column"
              class="text-right"
            >
              {{ value === null ? "—" : format(value) }}
            </td>
            <td
              v-if="marks.length > 0"
              :title="marksByDate.get(row.date)?.label"
            >
              <template v-if="marksByDate.get(row.date)">
                {{
                  $t("detail.notes.mark", {
                    number: marksByDate.get(row.date)!.number,
                  })
                }}
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </RhCard>
</template>
