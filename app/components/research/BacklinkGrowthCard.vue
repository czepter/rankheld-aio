<script setup lang="ts">
/* Backlinks or referring domains over time: provider months, then own days. */
import { computed, ref } from "vue";

import { dayLabel, growthRows, monthLabel } from "~/utils/backlinks-view";
import type { GrowthMetric } from "~/utils/backlinks-view";
import { formatUnitCount } from "~~/shared/utils/money";
import type { RhView } from "~/components/rh/RhSegToggle.vue";
import type {
  BacklinkHistoryPoint,
  BacklinkSnapshot,
} from "~~/shared/types/backlinks";

const props = defineProps<{
  points: BacklinkHistoryPoint[];
  snapshots: BacklinkSnapshot[];
  /** First day of the own recording. */
  since: string | null;
  /** Why there is no chart. */
  emptyText: string | null;
  fullRange: boolean;
}>();

const emit = defineEmits<{ range: [full: boolean] }>();

const { t, locale } = useI18n();

const metric = ref<GrowthMetric>("backlinks");
const view = ref<RhView>("chart");

const metrics = computed(() => [
  { value: "backlinks", label: t("research.backlinks.figures.backlinks") },
  {
    value: "referringDomains",
    label: t("research.backlinks.figures.referringDomains"),
  },
]);
const ranges = computed(() => [
  { value: "year", label: t("research.backlinks.growth.year") },
  { value: "all", label: t("research.backlinks.growth.all") },
]);
const range = computed({
  get: () => (props.fullRange ? "all" : "year"),
  set: (value: string) => emit("range", value === "all"),
});

const rows = computed(() =>
  growthRows(props.points, props.snapshots, metric.value),
);
const metricName = computed(
  () => metrics.value.find((m) => m.value === metric.value)!.label,
);
const count = (value: number) => formatUnitCount(value, locale.value)!;
</script>

<template>
  <RhCard class="min-w-0">
    <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
      <div class="min-w-0 grow basis-40">
        <h3 class="text-[15px] font-medium text-fg">
          {{ t("research.backlinks.growth.title") }}
        </h3>
        <p v-if="since" class="mt-1.5 text-sm text-fg-2">
          {{
            t("research.backlinks.growth.since", {
              date: dayLabel(since, locale),
            })
          }}
        </p>
      </div>
      <div v-if="!emptyText" class="flex flex-wrap items-center gap-3">
        <RhSegmented
          v-model="range"
          :options="ranges"
          :label="t('research.backlinks.growth.range')"
        />
        <RhSegmented
          v-model="metric"
          :options="metrics"
          :label="t('research.backlinks.growth.metric')"
        />
        <RhSegToggle
          v-model="view"
          :chart-label="t('research.backlinks.growth.chart')"
          :table-label="t('research.backlinks.growth.table')"
        />
      </div>
    </div>

    <p v-if="emptyText" class="mt-[22px] text-sm text-fg-2">{{ emptyText }}</p>
    <div v-else-if="view === 'chart'" class="mt-[22px] min-w-0">
      <RhLineChart
        :start-date="rows[0]!.date"
        :end-date="rows[rows.length - 1]!.date"
        :series="[
          { key: metric, name: metricName, color: 'blue', points: rows },
        ]"
        :summary="`${t('research.backlinks.growth.title')}: ${metricName}`"
        axis="count"
        :format="count"
      />
    </div>
    <div
      v-else
      class="mt-3.5 max-h-[236px] overflow-auto"
      role="region"
      :aria-label="t('research.backlinks.growth.table')"
      tabindex="0"
    >
      <table class="rh-table">
        <thead>
          <tr>
            <th>{{ t("research.backlinks.growth.date") }}</th>
            <th class="text-right">{{ metricName }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in [...rows].reverse()" :key="row.date">
            <td>
              {{
                row.recorded
                  ? dayLabel(row.date, locale)
                  : monthLabel(row.date.slice(0, 7), locale)
              }}
            </td>
            <td class="text-right tabular-nums">
              {{ row.value === null ? "–" : count(row.value) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </RhCard>
</template>
