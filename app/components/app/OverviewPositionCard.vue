<script setup lang="ts">
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type { NoteMark } from "~/utils/overview-notes";
import { positionRows, positionSeries } from "~/utils/overview-position";
import { formatDayRange, formatShortDay } from "~/utils/rh-chart";
import type { RhView } from "~/components/rh/RhSegToggle.vue";

/** "Ø Position" against the strongest competitor, 1 on top. */
const props = defineProps<{
  /** Null while the request has no answer. */
  board: CompetitorBoard | null;
  window: { startDate: string; endDate: string };
  marks: NoteMark[];
  competitorsPath: string;
  keywordsPath: string;
}>();

const view = ref<RhView>("chart");
const { t, locale } = useI18n();

const data = computed(() => positionSeries(props.board));
const rows = computed(() => positionRows(data.value.series));
const hasValues = computed(() =>
  rows.value.some((row) => row.own !== null || row.competitor !== null),
);

const subtitle = computed(() => {
  const days = formatDayRange(props.window.startDate, props.window.endDate);
  if (!props.board || data.value.series.length === 0) return days;
  return data.value.competitor
    ? t("overview.position.against", {
        range: days,
        name: data.value.competitor,
      })
    : days;
});

const ownName = computed(
  () => data.value.series[0]?.name ?? t("overview.position.ownDomain"),
);

const position = (value: number | null) =>
  value === null
    ? "—"
    : value.toLocaleString("de-DE", { maximumFractionDigits: 1 });
</script>

<template>
  <RhCard
    :title="t('searchConsole.kpi.position')"
    :subtitle="subtitle"
    class="min-w-0"
  >
    <template #actions>
      <NuxtLink :to="competitorsPath" class="rh-link text-[14.5px]">
        {{ t("serp.overview.visibility.link") }}
      </NuxtLink>
      <RhSegToggle
        v-model="view"
        :chart-label="t('searchConsole.chartView')"
        :table-label="t('searchConsole.tableView')"
      />
    </template>

    <p v-if="!board" class="mt-[22px] text-sm text-fg-2">
      {{ t("searchConsole.loadFailed") }}
    </p>
    <p v-else-if="data.series.length === 0" class="mt-[22px] text-sm text-fg-2">
      {{ t("overview.position.noKeywords") }}
      <NuxtLink :to="keywordsPath" class="rh-link">
        {{ t("serp.overview.movers.link") }}
      </NuxtLink>
    </p>
    <p v-else-if="!hasValues" class="mt-[22px] text-sm text-fg-2">
      {{ t("searchConsole.noData") }}
    </p>
    <RhLineChart
      v-else-if="view === 'chart'"
      class="mt-[22px]"
      :start-date="window.startDate"
      :end-date="window.endDate"
      :series="data.series"
      :marks="marks"
      inverted
      bridge-gaps
      :locale="locale"
      :summary="
        t('overview.position.summary', {
          from: formatShortDay(window.startDate),
          to: formatShortDay(window.endDate),
          names: data.series
            .map((line) => line.name)
            .join(t('overview.position.and')),
        })
      "
    />
    <div
      v-else
      class="mt-3.5 max-h-[236px] overflow-y-auto"
      role="region"
      :aria-label="
        t('searchConsole.asTable', { title: t('searchConsole.kpi.position') })
      "
      tabindex="0"
    >
      <table class="rh-table">
        <thead>
          <tr>
            <th>{{ t("overview.position.date") }}</th>
            <th class="text-right">{{ ownName }}</th>
            <th v-if="data.competitor" class="text-right">
              {{ data.competitor }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.date">
            <td>{{ formatShortDay(row.date) }}</td>
            <td class="text-right">{{ position(row.own) }}</td>
            <td v-if="data.competitor" class="text-right">
              {{ position(row.competitor) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </RhCard>
</template>
