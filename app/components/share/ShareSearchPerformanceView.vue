<script setup lang="ts">
import { searchConsoleKpis } from "~/utils/overview-kpis";
import { formatAxisDay, formatShortDay, listDays } from "~/utils/rh-chart";
import { positionBars } from "~/utils/search-console-section";
import { shiftIsoDay } from "~/utils/iso-day";
import { shareDay } from "~/utils/share-view";
import { localeTag } from "~~/shared/utils/locale-tag";

import type {
  ShareFigure,
  ShareSearchPerformanceData,
  SharePeriodDays,
} from "~~/shared/types/share";

const props = defineProps<{
  data: ShareSearchPerformanceData;
  from: string;
  to: string;
  periodDays: SharePeriodDays;
}>();

const { t, locale } = useI18n();

const count = (value: number) => value.toLocaleString(localeTag(locale.value));
const oneDecimal = (value: number) =>
  value.toLocaleString(localeTag(locale.value), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

const empty = computed(() => {
  const { sources, clicks, impressions, days, queries, pages } = props.data;
  return (
    sources.length === 0 ||
    (clicks.value === null &&
      impressions.value === null &&
      days.length === 0 &&
      queries.length === 0 &&
      pages.length === 0)
  );
});

const sourceName = computed(() => {
  const { sources } = props.data;
  return t(
    `sharePage.sources.${sources.length > 1 ? "both" : (sources[0] ?? "google")}`,
  );
});

/* `compared` and `previous` rest on the same sources; `value` may not. */
const difference = ({ compared, previous }: ShareFigure) =>
  compared === null || previous === null ? null : compared - previous;
const percentChange = (figure: ShareFigure) => {
  const delta = difference(figure);
  return delta === null || !figure.previous
    ? null
    : (delta / figure.previous) * 100;
};

/* Named when the changes rest on less than the figures do. */
const comparedOnly = computed(() => {
  const { sources, comparedSources } = props.data;
  return comparedSources.length > 0 && comparedSources.length < sources.length
    ? comparedSources
        .map((source) => t(`sharePage.sources.${source}`))
        .join(", ")
    : null;
});

/* The app's own tiles write the figures, so both read the same. */
const tiles = computed(() => {
  const { clicks, impressions, ctr, position } = props.data;
  const ctrDelta = difference(ctr);
  const figures = { clicks, impressions, ctr, position };
  return searchConsoleKpis(
    t,
    {
      totalClicks: clicks.value ?? 0,
      totalImpressions: impressions.value ?? 0,
      avgCtr: ctr.value ?? 0,
      avgPosition: position.value ?? 0,
      clicksDeltaPercent: percentChange(clicks),
      impressionsDeltaPercent: percentChange(impressions),
      ctrDeltaPoints: ctrDelta === null ? null : ctrDelta * 100,
      positionDelta: difference(position),
    },
    undefined,
    locale.value,
  ).map((tile) =>
    figures[tile.key as keyof typeof figures].value === null
      ? { key: tile.key, label: tile.label, value: "—" }
      : tile,
  );
});

const SOURCE_COLOR = { google: "blue", bing: "orange" } as const;
const series = computed(() =>
  props.data.sources.map((key) => ({ key, color: SOURCE_COLOR[key] })),
);

const clicksText = (day: { google: number; bing: number }) =>
  props.data.sources
    .map(
      (source) => `${t(`sharePage.sources.${source}`)} ${count(day[source])}`,
    )
    .join(", ");

/* How far one source's data may trail the other's. */
const SOURCE_LAG_DAYS = 3;

/*
 * Whole weeks counted back from the newest day every source has reached: the
 * period and the sources' delay leave odd days at both ends, and a short week
 * would look like a drop. Without one whole week the days are drawn.
 */
const weeks = computed(() => {
  const first = props.data.days[0]?.date;
  const newest = props.data.days.at(-1)?.date;
  if (props.periodDays === 28 || !first || !newest) return [];
  const reached = props.data.sources.map(
    (source) =>
      props.data.days.findLast((day) => day[source] > 0)?.date ?? newest,
  );
  const common = reached.reduce((a, b) => (a < b ? a : b), newest);
  const limit = shiftIsoDay(newest, -SOURCE_LAG_DAYS);
  /* A source without clicks for longer is quiet, not late. */
  const last = common < limit ? newest : common;
  const byDate = new Map(props.data.days.map((day) => [day.date, day]));
  const starts: string[] = [];
  for (let start = shiftIsoDay(last, -6); start >= first;) {
    starts.unshift(start);
    start = shiftIsoDay(start, -7);
  }
  return starts.map((start) => {
    const end = shiftIsoDay(start, 6);
    const sum = { google: 0, bing: 0 };
    for (const date of listDays(start, end)) {
      sum.google += byDate.get(date)?.google ?? 0;
      sum.bing += byDate.get(date)?.bing ?? 0;
    }
    return {
      key: start,
      label: formatShortDay(start, locale.value),
      text: `${formatShortDay(start, locale.value)}–${formatShortDay(end, locale.value)}: ${clicksText(sum)}`,
      values: props.data.sources.map((source) => sum[source]),
    };
  });
});

const days = computed(() => {
  const first = props.data.days[0]?.date;
  const last = props.data.days.at(-1)?.date;
  if (!first || !last) return [];
  const byDate = new Map(props.data.days.map((day) => [day.date, day]));
  return listDays(first, last).map((date) => {
    const day = byDate.get(date);
    const name = formatAxisDay(date, locale.value);
    return {
      key: date,
      label: formatShortDay(date, locale.value),
      text: day ? `${name}: ${clicksText(day)}` : `${name}: —`,
      values: day ? props.data.sources.map((source) => day[source]) : null,
    };
  });
});

const weekly = computed(() => weeks.value.length > 0);
const bars = computed(() => (weekly.value ? weeks.value : days.value));
const chartTitle = computed(() =>
  t(weekly.value ? "sharePage.clicksPerWeek" : "sharePage.clicksPerDay"),
);

const pages = computed(() => {
  const most = Math.max(1, ...props.data.pages.map((page) => page.clicks));
  return props.data.pages.map((page) => ({
    ...page,
    pct: (page.clicks / most) * 100,
  }));
});

const positions = computed(() => {
  const most = Math.max(0, ...props.data.positions.map((row) => row.clicks));
  if (most === 0) return [];
  return positionBars(
    t,
    props.data.positions.map((row) => ({
      bucket: row.key,
      clicks: row.clicks,
      queries: 0,
      impressions: 0,
    })),
    locale.value,
  ).map((bar) => ({
    key: bar.key,
    label: bar.key === "top51plus" ? t("sharePage.over50") : bar.label,
    clicks: bar.values[0]!,
    pct: (bar.values[0]! / most) * 100,
  }));
});

const ROW =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(3rem,auto)] items-center gap-3 border-b border-line-soft py-2.5 text-sm last:border-b-0 sm:grid-cols-[minmax(0,1fr)_104px_minmax(4rem,auto)]";
</script>

<template>
  <ShareHeading :title="t('sharePage.area.search_performance')">
    <RhChip v-if="data.sources.length > 0">{{ sourceName }}</RhChip>
    <RhChip v-if="comparedOnly">
      {{ t("sharePage.comparedSources", { source: comparedOnly }) }}
    </RhChip>
  </ShareHeading>

  <RhCard v-if="empty">
    <p class="text-sm text-fg-2">{{ t("sharePage.noData") }}</p>
  </RhCard>

  <template v-else>
    <RhDetailKpiStrip fit :items="tiles" />

    <RhCard class="mt-5">
      <h2 class="mb-3 text-[17px] font-medium text-fg">{{ chartTitle }}</h2>
      <p v-if="bars.length === 0" class="text-sm text-fg-2">
        {{ t("sharePage.noData") }}
      </p>
      <template v-else>
        <RhStackedBarChart
          :categories="bars"
          :series="series"
          :summary="chartTitle"
          :locale="locale"
          :height="220"
        />
        <ul
          v-if="data.sources.length > 1"
          class="mt-2 flex gap-4 text-[13px] text-fg-2"
        >
          <li
            v-for="source in data.sources"
            :key="source"
            class="flex items-center gap-1.5"
          >
            <span
              class="size-2.5 rounded-[3px]"
              :class="source === 'google' ? 'bg-blue' : 'bg-orange'"
              aria-hidden="true"
            />
            {{ t(`sharePage.sources.${source}`) }}
          </li>
        </ul>
      </template>
    </RhCard>

    <RhCard class="mt-5 min-w-0">
      <h2 class="mb-2 text-[17px] font-medium text-fg">
        {{ t("sharePage.topQueries") }}
      </h2>
      <p v-if="data.queries.length === 0" class="text-sm text-fg-2">
        {{ t("sharePage.noData") }}
      </p>
      <AppTableScroll v-else :label="t('sharePage.topQueries')">
        <table class="rh-table max-sm:[&_td]:!px-1 max-sm:[&_th]:!px-1">
          <caption class="sr-only">
            {{
              t("sharePage.topQueries")
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ t("sharePage.query") }}</th>
              <th scope="col" class="text-right">
                {{ t("sharePage.clicks") }}
              </th>
              <th scope="col" class="text-right">
                {{ t("sharePage.change") }}
              </th>
              <th scope="col" class="text-right max-sm:!whitespace-normal">
                {{ t("sharePage.averagePosition") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in data.queries" :key="index">
              <th
                scope="row"
                class="static !border-line-soft !py-2 !text-sm !font-normal !whitespace-normal wrap-anywhere !text-fg [tr:last-child>&]:!border-b-0"
              >
                {{ row.query }}
              </th>
              <td class="text-right">{{ count(row.clicks) }}</td>
              <td class="text-right">
                <ShareChange
                  :change="
                    row.comparedClicks === null || row.previousClicks === null
                      ? null
                      : row.comparedClicks - row.previousClicks
                  "
                />
              </td>
              <td class="text-right">
                {{ row.position === null ? "—" : oneDecimal(row.position) }}
              </td>
            </tr>
          </tbody>
        </table>
      </AppTableScroll>
    </RhCard>

    <div class="mt-5 grid gap-5 md:grid-cols-2">
      <RhCard class="min-w-0">
        <h2 class="mb-1 text-[17px] font-medium text-fg">
          {{ t("sharePage.topPages") }}
        </h2>
        <p v-if="pages.length === 0" class="mt-2 text-sm text-fg-2">
          {{ t("sharePage.noData") }}
        </p>
        <ul v-else>
          <li v-for="page in pages" :key="page.path" :class="ROW">
            <span class="min-w-0">
              <span class="block truncate font-mono text-fg" :title="page.path">
                {{ page.path }}
              </span>
              <span class="block text-[13px] text-fg-2">
                {{
                  t(
                    "sharePage.impressionCount",
                    { count: count(page.impressions) },
                    page.impressions,
                  )
                }}
              </span>
            </span>
            <RhMeter :pct="page.pct" />
            <span class="text-right text-fg">
              {{ count(page.clicks) }}
              <span class="sr-only">{{ t("sharePage.clicks") }}</span>
            </span>
          </li>
        </ul>
      </RhCard>

      <RhCard class="min-w-0">
        <h2 class="mb-1 text-[17px] font-medium text-fg">
          {{ t("sharePage.clicksByPosition") }}
        </h2>
        <p v-if="data.positionsFrom" class="text-[13px] text-fg-2">
          {{
            t("searchConsole.dataFrom", {
              date: shareDay(data.positionsFrom, locale),
            })
          }}
        </p>
        <p v-if="positions.length === 0" class="mt-2 text-sm text-fg-2">
          {{ t("sharePage.noData") }}
        </p>
        <ul v-else>
          <li v-for="row in positions" :key="row.key" :class="ROW">
            <span class="text-fg">{{ row.label }}</span>
            <RhMeter :pct="row.pct" />
            <span class="text-right text-fg">{{ count(row.clicks) }}</span>
          </li>
        </ul>
      </RhCard>
    </div>
  </template>
</template>
