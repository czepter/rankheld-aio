<script setup lang="ts">
/* New links up, lost links down, one pair per month. */
import { useElementSize } from "@vueuse/core";
import { computed, ref } from "vue";

import { monthLabel, newLostRows } from "~/utils/backlinks-view";
import type { GrowthMetric } from "~/utils/backlinks-view";
import { formatUnitCount } from "~~/shared/utils/money";
import { niceStep } from "~/utils/rh-chart";
import type { RhView } from "~/components/rh/RhSegToggle.vue";
import type { BacklinkHistoryPoint } from "~~/shared/types/backlinks";

const props = defineProps<{
  points: BacklinkHistoryPoint[];
  emptyText: string | null;
}>();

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

const rows = computed(() => newLostRows(props.points, metric.value));
const count = (value: number) => formatUnitCount(value, locale.value)!;

const frame = ref<HTMLElement | null>(null);
const { width } = useElementSize(frame, { width: 520, height: 0 });

const HEIGHT = 236;
const TOP = 8;
const BOTTOM = 28;
const LEFT = 46;
const LEGEND = 64;

const chart = computed(() => {
  const up = Math.max(0, ...rows.value.map((row) => row.added));
  const down = Math.max(0, ...rows.value.map((row) => row.lost));
  const step = niceStep(up + down || 1, 3);
  const max = Math.max(step, Math.ceil(up / step) * step);
  const min = -Math.ceil(down / step) * step;
  const plot = HEIGHT - TOP - BOTTOM;
  const y = (value: number) => TOP + ((max - value) / (max - min)) * plot;
  const plotWidth = Math.max(width.value - LEFT - LEGEND, 1);
  const slot = plotWidth / Math.max(rows.value.length, 1);
  const bar = Math.max(1, Math.min(30, slot * 0.62));
  /* A label needs about 34px. */
  const every = Math.max(1, Math.ceil(34 / slot));
  const ticks = [];
  for (let tick = min; tick <= max; tick += step) ticks.push(tick);

  return {
    plotWidth,
    zero: y(0),
    ticks: ticks.map((tick) => ({ tick, y: y(tick) })),
    bars: rows.value.map((row, index) => {
      const x = LEFT + index * slot + (slot - bar) / 2;
      const month = monthLabel(row.month, locale.value);
      return {
        month: row.month,
        x,
        width: bar,
        added: { y: y(row.added), height: y(0) - y(row.added) },
        lost: { height: y(-row.lost) - y(0) },
        label:
          (rows.value.length - 1 - index) % every === 0
            ? month.split(" ")[0]
            : null,
        text: t("research.backlinks.newLost.bar", {
          month,
          added: count(row.added),
          lost: count(row.lost),
        }),
      };
    }),
  };
});
</script>

<template>
  <RhCard class="min-w-0">
    <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
      <div class="min-w-0 grow basis-40">
        <h3 class="text-[15px] font-medium text-fg">
          {{ t("research.backlinks.newLost.title") }}
        </h3>
        <p class="mt-1.5 text-sm text-fg-2">
          {{ t("research.backlinks.newLost.perMonth") }}
        </p>
      </div>
      <div v-if="!emptyText" class="flex flex-wrap items-center gap-3">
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
    <div
      v-else-if="view === 'chart'"
      ref="frame"
      class="mt-[22px] w-full min-w-0"
    >
      <svg
        width="100%"
        :height="HEIGHT"
        :viewBox="`0 0 ${width} ${HEIGHT}`"
        class="block text-[12px]"
        role="img"
        :aria-label="t('research.backlinks.newLost.title')"
      >
        <g v-for="line in chart.ticks" :key="line.tick">
          <line
            :x1="LEFT"
            :x2="LEFT + chart.plotWidth"
            :y1="line.y"
            :y2="line.y"
            :stroke="line.tick === 0 ? 'var(--chart-guide)' : 'var(--grid)'"
          />
          <text
            :x="LEFT - 10"
            :y="line.y + 4"
            text-anchor="end"
            fill="var(--rh-muted)"
          >
            {{ count(line.tick) }}
          </text>
        </g>
        <g v-for="bar in chart.bars" :key="bar.month">
          <title>{{ bar.text }}</title>
          <rect
            :x="bar.x"
            :y="bar.added.y"
            :width="bar.width"
            :height="bar.added.height"
            rx="2"
            fill="var(--blue)"
          />
          <rect
            :x="bar.x"
            :y="chart.zero"
            :width="bar.width"
            :height="bar.lost.height"
            rx="2"
            fill="var(--orange)"
          />
          <text
            v-if="bar.label"
            :x="bar.x + bar.width / 2"
            :y="HEIGHT - 6"
            text-anchor="middle"
            fill="var(--rh-muted)"
          >
            {{ bar.label }}
          </text>
        </g>
        <text
          :x="LEFT + chart.plotWidth + 8"
          :y="chart.zero - 8"
          class="font-medium"
          fill="var(--blue-ink)"
        >
          {{ t("research.backlinks.newLost.added") }}
        </text>
        <text
          :x="LEFT + chart.plotWidth + 8"
          :y="chart.zero + 18"
          class="font-medium"
          fill="var(--orange)"
        >
          {{ t("research.backlinks.newLost.lost") }}
        </text>
      </svg>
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
            <th>{{ t("research.backlinks.newLost.month") }}</th>
            <th class="text-right">
              {{ t("research.backlinks.newLost.addedHead") }}
            </th>
            <th class="text-right">
              {{ t("research.backlinks.newLost.lostHead") }}
            </th>
            <th class="text-right">
              {{ t("research.backlinks.newLost.balance") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in [...rows].reverse()" :key="row.month">
            <td>{{ monthLabel(row.month, locale) }}</td>
            <td class="text-right tabular-nums">{{ count(row.added) }}</td>
            <td class="text-right tabular-nums">{{ count(row.lost) }}</td>
            <td class="text-right tabular-nums">
              {{ count(row.added - row.lost) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </RhCard>
</template>
