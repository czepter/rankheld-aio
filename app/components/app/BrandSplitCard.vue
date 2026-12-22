<script setup lang="ts">
/* Clicks per day of brand and non-brand searches, with both side by side. */
import { splitRows, weekPlotDay, type SplitRow } from "~/utils/brand-split";
import { localeTag } from "~~/shared/utils/locale-tag";
import { listDays, formatShortDay } from "~/utils/rh-chart";
import { DELTA_TONE_CLASS } from "~~/shared/utils/rh-delta";
import type { NoteMark } from "~/utils/overview-notes";
import type { BrandSplitResponse } from "~~/shared/types/gsc-brand";

const props = defineProps<{
  split: BrandSplitResponse;
  /** The same answer for the comparison window, when it has arrived. */
  previous: BrandSplitResponse | null;
  startDate: string;
  endDate: string;
  /** "branded" and "non_branded" draw only that line. */
  brand: string;
  marks?: NoteMark[];
}>();

const { t, locale } = useI18n();
const count = (value: number) => value.toLocaleString(localeTag(locale.value));

const rows = computed(() =>
  splitRows(
    t,
    props.split.series,
    props.previous?.status === "ready" ? props.previous.series : null,
    locale.value,
  ),
);

const byDate = computed(
  () => new Map(props.split.series.map((point) => [point.date, point])),
);

/* Bing sends its queries per week: one point per whole week, drawn on the last
   day of its week so the line runs up to the end of the window. */
const weekly = computed(() => props.split.granularity === "week");

const series = computed(() => {
  const days = weekly.value
    ? props.split.series.map((point) => point.date)
    : listDays(props.startDate, props.endDate);
  const plotDay = (date: string) =>
    weekly.value ? weekPlotDay(date, props.endDate) : date;
  const line = (segment: "nonBrand" | "brand") => ({
    key: segment,
    name: t(`searchConsole.split.${segment}`),
    color: segment === "brand" ? ("orange" as const) : ("blue" as const),
    points: days.map((date) => ({
      date: plotDay(date),
      value: byDate.value.get(date)?.[segment].clicks ?? null,
    })),
  });
  if (props.brand === "branded") return [line("brand")];
  if (props.brand === "non_branded") return [line("nonBrand")];
  return [line("nonBrand"), line("brand")];
});

/* Clicks of the property that carry no query, so neither side holds them. */
const withoutQuery = computed(() => {
  const { propertyClicks, brandClicks, nonBrandClicks } = props.split.totals;
  const rest = propertyClicks - brandClicks - nonBrandClicks;
  return rest > 0 ? count(rest) : null;
});

const days = computed(() =>
  [...props.split.series].sort((a, b) => b.date.localeCompare(a.date)),
);

const label = (row: SplitRow) => t(`searchConsole.split.rows.${row.key}`);
</script>

<template>
  <RhChartCard
    :title="
      $t(weekly ? 'searchConsole.split.titleWeek' : 'searchConsole.split.title')
    "
    state="ready"
    :chart-label="$t('searchConsole.chartView')"
    :table-label="$t('searchConsole.tableView')"
    :table-region-label="
      t('searchConsole.asTable', {
        title: t(
          weekly
            ? 'searchConsole.split.titleWeek'
            : 'searchConsole.split.title',
        ),
      })
    "
  >
    <template #chart>
      <div
        class="grid items-start gap-x-10 gap-y-6 xl:grid-cols-[minmax(0,1fr)_440px]"
      >
        <RhLineChart
          :start-date="startDate"
          :end-date="endDate"
          :series="series"
          :marks="marks"
          axis="count"
          :height="300"
          :locale="locale"
          :summary="
            $t(
              weekly
                ? 'searchConsole.split.summaryWeek'
                : 'searchConsole.split.summary',
            )
          "
        />
        <div class="min-w-0">
          <table class="w-full border-collapse text-sm">
            <thead>
              <tr class="border-b border-line text-[13px] text-fg-2">
                <th class="pb-2.5">
                  <span class="sr-only">{{
                    $t("searchConsole.split.metric")
                  }}</span>
                </th>
                <th class="pb-2.5 pl-3 text-right font-medium">
                  <span
                    class="mr-1.5 inline-block size-2.5 rounded-[3px] bg-blue"
                    aria-hidden="true"
                  />{{ $t("searchConsole.split.nonBrand") }}
                </th>
                <th class="pb-2.5 pl-3 text-right font-medium">
                  <span
                    class="mr-1.5 inline-block size-2.5 rounded-[3px] bg-orange"
                    aria-hidden="true"
                  />{{ $t("searchConsole.split.brand") }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in rows"
                :key="row.key"
                class="border-b border-line-soft last:border-b-0"
              >
                <th class="py-2.5 text-left font-normal text-fg">
                  {{ label(row) }}
                </th>
                <td
                  v-for="(cell, index) in [row.nonBrand, row.brand]"
                  :key="index"
                  class="py-2.5 pl-3 text-right tabular-nums"
                >
                  <span class="block text-[15.5px] text-fg">{{
                    cell.value
                  }}</span>
                  <span
                    v-if="cell.change"
                    class="block text-[13px]"
                    :class="DELTA_TONE_CLASS[cell.tone]"
                    >{{ cell.change }}</span
                  >
                </td>
              </tr>
            </tbody>
          </table>
          <p
            v-if="withoutQuery"
            class="mt-3 flex justify-between gap-3 text-[13.5px] text-fg-3"
          >
            <span>{{ $t("searchConsole.split.withoutQuery") }}</span>
            <span class="tabular-nums">{{ withoutQuery }}</span>
          </p>
        </div>
      </div>
    </template>
    <template #table>
      <table class="rh-table">
        <thead>
          <tr>
            <th>
              {{
                $t(
                  weekly
                    ? "searchConsole.split.week"
                    : "searchConsole.split.day",
                )
              }}
            </th>
            <th class="text-right">{{ $t("searchConsole.split.nonBrand") }}</th>
            <th class="text-right">{{ $t("searchConsole.split.brand") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="point in days" :key="point.date">
            <td>{{ formatShortDay(point.date, locale) }}</td>
            <td class="text-right">
              {{ count(point.nonBrand.clicks) }}
            </td>
            <td class="text-right">
              {{ count(point.brand.clicks) }}
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </RhChartCard>
</template>
