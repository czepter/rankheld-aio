<script setup lang="ts">
import type { NoteMark } from "~/utils/overview-notes";
import { formatDayRange, formatShortDay, listDays } from "~/utils/rh-chart";
import type { RhView } from "~/components/rh/RhSegToggle.vue";

/** "Klicks pro Tag": one bar per day of the Search Console window. */
const props = defineProps<{
  trend: ReadonlyArray<{
    date: string;
    clicks: number;
    impressions: number;
    ctr: number;
  }>;
  window: { startDate: string; endDate: string };
  marks: NoteMark[];
  failed?: boolean;
  /** False while no Search Console property is attached. */
  connected: boolean;
  queriesPath: string;
}>();

const emit = defineEmits<{ "select-day": [date: string] }>();

const { t } = useI18n();

const view = ref<RhView>("chart");

/* Why there are no bars. */
const notice = computed(() => {
  if (!props.connected) return t("searchConsole.notConnected");
  return props.failed
    ? t("searchConsole.loadFailed")
    : t("searchConsole.noData");
});

/* The axis holds every day of the window; a day without data has no bar. */
const points = computed(() => {
  const byDate = new Map(props.trend.map((point) => [point.date, point]));
  return listDays(props.window.startDate, props.window.endDate).map((date) => ({
    date,
    value: byDate.get(date)?.clicks ?? null,
  }));
});

const tableRows = computed(() =>
  [...props.trend].sort((a, b) => b.date.localeCompare(a.date)),
);

const total = computed(() =>
  props.trend.reduce((sum, point) => sum + point.clicks, 0),
);

const count = (value: number) => value.toLocaleString("de-DE");

const percent = (ratio: number) =>
  `${(ratio * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
</script>

<template>
  <RhCard
    :title="t('overview.clicks.title')"
    :subtitle="formatDayRange(window.startDate, window.endDate)"
    class="min-w-0"
  >
    <template #actions>
      <NuxtLink :to="queriesPath" class="rh-link text-[14.5px]">
        {{ t("searchConsole.openQueries") }}
      </NuxtLink>
      <RhSegToggle
        v-model="view"
        :chart-label="t('searchConsole.chartView')"
        :table-label="t('searchConsole.tableView')"
      />
    </template>

    <p v-if="trend.length === 0" class="mt-[22px] text-sm text-fg-2">
      {{ notice }}
    </p>
    <RhBarChart
      v-else-if="view === 'chart'"
      class="mt-[22px]"
      :points="points"
      :marks="marks"
      :unit="t('overview.clicks.unit')"
      :no-data="t('detail.common.noData')"
      :summary="
        t('overview.clicks.summary', {
          from: formatShortDay(window.startDate),
          to: formatShortDay(window.endDate),
          total: count(total),
        })
      "
      @select="emit('select-day', $event)"
    />
    <div
      v-else
      class="mt-3.5 max-h-[236px] overflow-y-auto"
      role="region"
      :aria-label="
        t('searchConsole.asTable', { title: t('overview.clicks.title') })
      "
      tabindex="0"
    >
      <table class="rh-table">
        <thead>
          <tr>
            <th>{{ t("overview.clicks.day") }}</th>
            <th class="text-right">{{ t("searchConsole.kpi.clicks") }}</th>
            <th class="text-right">
              {{ t("searchConsole.kpi.impressions") }}
            </th>
            <th class="text-right">{{ t("searchConsole.kpi.ctr") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in tableRows" :key="row.date">
            <td>{{ formatShortDay(row.date) }}</td>
            <td class="text-right">{{ count(row.clicks) }}</td>
            <td class="text-right">{{ count(row.impressions) }}</td>
            <td class="text-right">{{ percent(row.ctr) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </RhCard>
</template>
