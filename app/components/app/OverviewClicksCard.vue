<script setup lang="ts">
import type { NoteMark } from "~/utils/overview-notes";
import { formatShortDay, listDays } from "~/utils/rh-chart";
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
  /** Newest data day; null when there is none to name. */
  dataThrough: string | null;
  queriesPath: string;
}>();

const emit = defineEmits<{ "select-day": [date: string] }>();

const view = ref<RhView>("chart");

/* Without a data day the window merely ends today, which is no "Stand". */
const subtitle = computed(() =>
  props.dataThrough
    ? `Letzte 28 Tage, Stand ${formatShortDay(props.dataThrough)}`
    : "Letzte 28 Tage",
);

/* Why there are no bars. */
const notice = computed(() => {
  if (!props.connected) return "Search Console nicht verbunden.";
  return props.failed
    ? "Die Klicks konnten nicht geladen werden."
    : "Keine Klickdaten in diesem Zeitraum.";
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
  <RhCard title="Klicks pro Tag" :subtitle="subtitle" class="min-w-0">
    <template #actions>
      <NuxtLink :to="queriesPath" class="rh-link text-[14.5px]">
        Suchanfragen öffnen
      </NuxtLink>
      <RhSegToggle v-model="view" />
    </template>

    <p v-if="trend.length === 0" class="mt-[22px] text-sm text-fg-2">
      {{ notice }}
    </p>
    <RhBarChart
      v-else-if="view === 'chart'"
      class="mt-[22px]"
      :points="points"
      :marks="marks"
      unit="Klicks"
      :summary="`Klicks pro Tag vom ${formatShortDay(window.startDate)} bis ${formatShortDay(window.endDate)}, zusammen ${count(total)}`"
      @select="emit('select-day', $event)"
    />
    <div
      v-else
      class="mt-3.5 max-h-[236px] overflow-y-auto"
      role="region"
      aria-label="Klicks pro Tag als Tabelle"
      tabindex="0"
    >
      <table class="rh-table">
        <thead>
          <tr>
            <th>Tag</th>
            <th class="text-right">Klicks</th>
            <th class="text-right">Impressionen</th>
            <th class="text-right">CTR</th>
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
