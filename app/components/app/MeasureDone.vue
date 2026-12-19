<script setup lang="ts">
import type { ProjectOverviewData } from "~/composables/useProjectData";
import { effectLines } from "~/utils/measure-detail";
import {
  doneChartRange,
  doneRows,
  measurePageLabel,
  type DoneRange,
} from "~/utils/measures";
import { formatIsoDay } from "~~/shared/utils/detail-format";
import {
  marksInRange,
  noteMarks,
  type OverviewNote,
} from "~/utils/overview-notes";
import { DELTA_TONE_CLASS } from "~~/shared/utils/rh-delta";
import { listDays } from "~/utils/rh-chart";
import type { MeasureDto } from "~~/shared/types/measures";

/* The panel of the "Erledigt" tile: what was done, what it did to the clicks,
   and the clicks of the whole property with the marks of the notes. */
const props = defineProps<{
  projectId: string;
  measures: MeasureDto[];
  selectedId: string | null;
  today: string;
  domain: string;
}>();

const emit = defineEmits<{ select: [id: string] }>();

const { t, locale } = useI18n();

const range = ref<DoneRange>("90");
const rangeOptions = computed(() => [
  { value: "90", label: t("measures.list.done.days") },
  { value: "all", label: t("measures.list.done.all") },
]);

const rows = computed(() => doneRows(props.measures, range.value, props.today));
const chartRange = computed(() =>
  doneChartRange(rows.value, range.value, props.today),
);

/* Both requests run in the browser once the panel is open. A property without
   Search Console answers with nothing or an error; either way there is no
   chart and no message. */
const api = `/api/projects/${encodeURIComponent(props.projectId)}`;
const doneSignature = computed(() =>
  props.measures
    .filter((measure) => measure.status === "done")
    .map((measure) => `${measure.id}:${measure.doneOn}`)
    .join(","),
);

const { data: overview } = useAsyncData(
  computed(
    () =>
      `measure-clicks:${props.projectId}:${chartRange.value.startDate}:${chartRange.value.endDate}`,
  ),
  async () => {
    const query = new URLSearchParams({
      ...chartRange.value,
      compare: "previous",
    });
    try {
      return await $fetch<ProjectOverviewData>(`${api}/overview?${query}`);
    } catch {
      return null;
    }
  },
  { server: false, lazy: true, default: () => null, watch: [chartRange] },
);

const { data: notes } = useAsyncData(
  `measure-notes:${props.projectId}`,
  async () => {
    try {
      const result = await $fetch<{ annotations: OverviewNote[] }>(
        `${api}/annotations`,
      );
      return result.annotations;
    } catch {
      return [];
    }
  },
  {
    server: false,
    lazy: true,
    default: () => [] as OverviewNote[],
    watch: [doneSignature],
  },
);

/* The numbers are the app's: one per note day over all notes. */
const allMarks = computed(() =>
  noteMarks(notes.value, [{ startDate: "0000-01-01", endDate: "9999-12-31" }]),
);
const markNumber = (day: string | null) =>
  allMarks.value.find((mark) => mark.date === day)?.number ?? null;
const chartMarks = computed(() =>
  marksInRange(allMarks.value, chartRange.value),
);

const points = computed(() => {
  const byDate = new Map(
    (overview.value?.trend ?? []).map((point) => [point.date, point.clicks]),
  );
  return listDays(chartRange.value.startDate, chartRange.value.endDate).map(
    (date) => ({ date, value: byDate.get(date) ?? null }),
  );
});
const hasChart = computed(() =>
  points.value.some((point) => point.value !== null),
);

const path = (measure: MeasureDto) =>
  measure.pages[0]
    ? measurePageLabel(measure.pages[0].url, props.domain)
    : null;

const lines = (measure: MeasureDto) =>
  measure.effect ? effectLines(measure.effect, locale.value) : null;

/* The header row is hidden below md, so each cell names its own number there
   and for a screen reader from md up. */
const labelClass = "text-fg-3 md:sr-only";

const columns =
  "md:grid-cols-[28px_minmax(0,1fr)_104px_150px_96px_130px] md:gap-x-4";
</script>

<template>
  <div data-detail-panel class="min-w-0">
    <RhSegmented
      v-model="range"
      :options="rangeOptions"
      :label="$t('measures.list.done.range')"
    />

    <p v-if="rows.length === 0" class="mt-4 text-sm text-fg-2">
      {{ $t("measures.list.done.empty") }}
    </p>
    <div v-else class="mt-4">
      <div
        class="hidden items-center border-b border-line-soft pb-2.5 text-[13px] text-fg-2 md:grid"
        :class="columns"
        aria-hidden="true"
      >
        <span />
        <span>{{ $t("measures.list.done.measure") }}</span>
        <span>{{ $t("measures.list.done.on") }}</span>
        <span>{{ $t("measures.list.done.clicks") }}</span>
        <span>{{ $t("measures.list.done.change") }}</span>
        <span>{{ $t("measures.list.done.position") }}</span>
      </div>
      <ul>
        <li
          v-for="row in rows"
          :key="row.id"
          class="relative grid grid-cols-[28px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-b border-line-soft py-3.5 transition-colors hover:bg-hover md:py-4"
          :class="[columns, selectedId === row.id ? 'bg-hover' : '']"
        >
          <span
            class="grid size-5 place-items-center rounded-full border border-chart-mark bg-card text-[11px] font-semibold text-fg tabular-nums"
            :title="
              markNumber(row.doneOn)
                ? $t('measures.list.done.mark', {
                    number: markNumber(row.doneOn),
                  })
                : undefined
            "
          >
            {{ markNumber(row.doneOn) }}
          </span>
          <span class="min-w-0">
            <button
              type="button"
              class="block w-full cursor-pointer text-left text-sm text-fg after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
              :aria-current="selectedId === row.id ? 'true' : undefined"
              @click="emit('select', row.id)"
            >
              {{ row.title }}
            </button>
            <span
              v-if="path(row)"
              class="block truncate font-mono text-[12.5px] text-fg-2"
              >{{ path(row) }}</span
            >
          </span>
          <span class="col-start-2 text-sm tabular-nums md:col-start-auto">
            <span :class="labelClass">{{ $t("measures.list.done.on") }}: </span>
            {{ formatIsoDay(row.doneOn!, locale) }}
          </span>
          <template v-if="lines(row)">
            <span class="col-start-2 text-sm tabular-nums md:col-start-auto">
              <span :class="labelClass"
                >{{ $t("measures.list.done.clicks") }}:
              </span>
              <template v-if="lines(row)![0]!.state === 'ready'">
                {{ lines(row)![0]!.before }}
                <span class="text-fg-3">→</span>
                {{ lines(row)![0]!.after }}
              </template>
              <template v-else-if="lines(row)![0]!.state === 'pending'">
                {{
                  $t("measures.list.detail.from", {
                    date: formatIsoDay(lines(row)![0]!.completeFrom, locale),
                  })
                }}
              </template>
              <template v-else>–</template>
              <span
                v-if="
                  lines(row)![0]!.state === 'ready' && lines(row)![0]!.partial
                "
                class="block text-[12.5px] text-fg-3"
                >{{
                  $t("measures.list.detail.completeFrom", {
                    date: formatIsoDay(lines(row)![0]!.completeFrom, locale),
                  })
                }}</span
              >
            </span>
            <span
              class="col-start-2 text-sm tabular-nums md:col-start-auto"
              :class="DELTA_TONE_CLASS[lines(row)![0]!.tone]"
            >
              <span :class="labelClass"
                >{{ $t("measures.list.done.change") }}:
              </span>
              {{ lines(row)![0]!.change ?? "–" }}
            </span>
            <span class="col-start-2 text-sm tabular-nums md:col-start-auto">
              <span :class="labelClass"
                >{{ $t("measures.list.done.position") }}:
              </span>
              <template v-if="lines(row)![1]!.state === 'ready'">
                {{ lines(row)![1]!.before }}
                <span class="text-fg-3">→</span>
                {{ lines(row)![1]!.after }}
              </template>
              <template v-else>–</template>
            </span>
          </template>
          <template v-else>
            <span class="col-start-2 text-sm md:col-start-auto">
              <span :class="labelClass"
                >{{ $t("measures.list.done.clicks") }}:
              </span>
              –
            </span>
            <span class="hidden md:block">–</span>
            <span class="hidden md:block">–</span>
          </template>
        </li>
      </ul>
    </div>

    <div v-if="hasChart" class="mt-6">
      <h4 class="text-[13.5px] font-medium text-fg">
        {{ $t("measures.list.done.chartTitle") }}
      </h4>
      <RhLineChart
        class="mt-3"
        :start-date="chartRange.startDate"
        :end-date="chartRange.endDate"
        :series="[
          {
            key: 'clicks',
            name: $t('measures.list.done.clicksSeries'),
            color: 'blue',
            points,
          },
        ]"
        :marks="chartMarks"
        axis="count"
        :locale="locale"
        :height="200"
        :summary="
          $t('measures.list.done.chartSummary', {
            from: formatIsoDay(chartRange.startDate, locale),
            to: formatIsoDay(chartRange.endDate, locale),
          })
        "
      />
    </div>
  </div>
</template>
