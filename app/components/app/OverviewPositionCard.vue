<script setup lang="ts">
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type { NoteMark } from "~/utils/overview-notes";
import { positionRows, positionSeries } from "~/utils/overview-position";
import { formatShortDay } from "~/utils/rh-chart";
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

const data = computed(() => positionSeries(props.board));
const rows = computed(() => positionRows(data.value.series));
const hasValues = computed(() =>
  rows.value.some((row) => row.own !== null || row.competitor !== null),
);

const subtitle = computed(() => {
  if (!props.board || data.value.series.length === 0) {
    return "Letzte 30 Tage";
  }
  return data.value.competitor
    ? `Gegen den stärksten Wettbewerber, ${data.value.competitor}`
    : "Noch kein Wettbewerber angelegt";
});

const ownName = computed(() => data.value.series[0]?.name ?? "Eigene Domain");

const position = (value: number | null) =>
  value === null
    ? "—"
    : value.toLocaleString("de-DE", { maximumFractionDigits: 1 });
</script>

<template>
  <RhCard title="Ø Position" :subtitle="subtitle" class="min-w-0">
    <template #actions>
      <NuxtLink :to="competitorsPath" class="rh-link text-[14.5px]">
        Wettbewerber öffnen
      </NuxtLink>
      <RhSegToggle v-model="view" />
    </template>

    <p v-if="!board" class="mt-[22px] text-sm text-fg-2">
      Die Positionen konnten nicht geladen werden.
    </p>
    <p v-else-if="data.series.length === 0" class="mt-[22px] text-sm text-fg-2">
      Keine getrackten Keywords.
      <NuxtLink :to="keywordsPath" class="rh-link">Keywords öffnen</NuxtLink>
    </p>
    <p v-else-if="!hasValues" class="mt-[22px] text-sm text-fg-2">
      Noch keine Positionen in den letzten 30 Tagen.
    </p>
    <RhLineChart
      v-else-if="view === 'chart'"
      class="mt-[22px]"
      :start-date="window.startDate"
      :end-date="window.endDate"
      :series="data.series"
      :marks="marks"
      inverted
      :summary="`Durchschnittliche Position vom ${formatShortDay(window.startDate)} bis ${formatShortDay(window.endDate)}: ${data.series.map((line) => line.name).join(' und ')}`"
    />
    <div
      v-else
      class="mt-3.5 max-h-[236px] overflow-y-auto"
      role="region"
      aria-label="Ø Position als Tabelle"
      tabindex="0"
    >
      <table class="rh-table">
        <thead>
          <tr>
            <th>Datum</th>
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
