<script setup lang="ts">
import { headlineTiles, sharedHeadline } from "~/utils/serp-headline";
import { shareDay, shareNumber } from "~/utils/share-view";
import { unknownRankLabel } from "~/utils/unknown-rank";
import { percentSign } from "~~/shared/utils/locale-tag";

import type { SerpRankBuckets } from "~~/shared/types/serp-rankings";
import type { ShareOverviewData } from "~~/shared/types/share";

const props = defineProps<{
  data: ShareOverviewData;
  from: string;
  to: string;
  updatedAt: string | null;
}>();

const { t, locale } = useI18n();
const percent = (value: number) =>
  `${shareNumber(value, locale.value)}${percentSign(locale.value)}`;

/* A period without a measurement, in a project that has been measured; one
   with measurements but no complete day is unknown. */
const empty = computed(() =>
  !props.data.asOf && props.data.trend.length > 0
    ? unknownRankLabel(t)
    : t(
        props.updatedAt
          ? "sharePage.noMeasurementInPeriod"
          : "sharePage.noMeasurement",
      ),
);

const asOfDay = computed(() =>
  props.data.asOf ? shareDay(props.data.asOf, locale.value) : "",
);

const tiles = computed(() =>
  headlineTiles(t, sharedHeadline(props.data), locale.value).map(
    ({ key, value, change, tone }) => ({
      key,
      label: t(`sharePage.${key}`),
      value:
        key === "visibility" && value !== "—"
          ? `${value}${percentSign(locale.value)}`
          : value,
      /* No line at all where the period before has nothing to compare with. */
      ...(change === null ? {} : { change, tone }),
    }),
  ),
);

const metric = ref<"visibility" | "averagePosition">("visibility");
const metrics = computed(() =>
  (["visibility", "averagePosition"] as const).map((value) => ({
    value,
    label: t(`sharePage.${value}`),
  })),
);
const points = computed(() =>
  props.data.trend.map((point) => ({
    date: point.date,
    value: point[metric.value],
  })),
);
const charted = computed(() =>
  points.value.some((point) => point.value !== null),
);
const series = computed(() => [
  {
    key: metric.value,
    name: t(`sharePage.${metric.value}`),
    color: "blue" as const,
    own: true,
    points: points.value,
    /* Why a day has no value (RANKH-160): kinds and counts, no keyword. */
    gaps: (props.data.trendGaps ?? []).flatMap((day) =>
      day[metric.value].length > 0
        ? [{ date: day.date, reasons: day[metric.value] }]
        : [],
    ),
  },
]);
const pointText = (value: number | null) => {
  if (value === null) return "—";
  return metric.value === "visibility"
    ? percent(value)
    : shareNumber(value, locale.value);
};

/* `from`: a range that starts below the measured depth is not shown. */
const RANGES: Array<{
  key: string;
  from?: number;
  of: (keyof SerpRankBuckets)[];
}> = [
  { key: "top3", of: ["top1", "top2to3"] },
  { key: "top10", of: ["top4to10"] },
  { key: "top20", from: 11, of: ["top11to20"] },
  { key: "top100", from: 21, of: ["top21to50", "top51to100"] },
  { key: "unranked", of: ["unranked"] },
];
const distribution = computed(() => {
  const { current, previous } = props.data.distribution;
  if (!current) return [];
  const measured = RANGES.filter(
    ({ from = 1 }) => from <= props.data.measurementDepth,
  );
  const rows = measured.map(({ key, of }) => ({
    key,
    now: of.reduce((sum, bucket) => sum + current[bucket], 0),
    before: previous && of.reduce((sum, bucket) => sum + previous[bucket], 0),
  }));
  const most = Math.max(1, ...rows.flatMap((r) => [r.now, r.before ?? 0]));
  return rows.map((row) => ({
    ...row,
    nowPct: (row.now / most) * 100,
    beforePct: ((row.before ?? 0) / most) * 100,
  }));
});
const hasPositions = computed(() =>
  distribution.value.some((row) => row.now > 0 || row.before),
);

const competitors = computed(() => {
  const most = Math.max(
    0,
    ...props.data.competitors.map((row) => row.visibility ?? 0),
  );
  return props.data.competitors.map((row) => ({
    ...row,
    pct: most > 0 ? ((row.visibility ?? 0) / most) * 100 : 0,
  }));
});

const BAR_ROW =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-3 border-b border-line-soft py-2.5 text-sm last:border-b-0 sm:grid-cols-[170px_minmax(0,1fr)_auto]";
</script>

<template>
  <ShareHeading :title="t('sharePage.overviewTitle')">
    <RhChip>
      {{
        updatedAt
          ? t("sharePage.measured", { date: shareDay(updatedAt, locale) })
          : t("sharePage.noMeasurement")
      }}
    </RhChip>
  </ShareHeading>

  <p v-if="data.asOf" class="mb-2 text-[13px] text-fg-2">
    {{ t("serp.overview.rankBucketsAsOf", { date: asOfDay }) }}
  </p>
  <RhDetailKpiStrip fit :items="tiles" />

  <RhCard class="mt-5">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2 class="text-[17px] font-medium text-fg">
        {{ t("sharePage.trend") }}
      </h2>
      <RhSegmented
        v-model="metric"
        :options="metrics"
        :label="t('sharePage.trend')"
      />
    </div>
    <p v-if="!charted" class="text-sm text-fg-2">
      {{ empty }}
    </p>
    <template v-else>
      <RhLineChart
        :key="metric"
        :start-date="from"
        :end-date="to"
        :series="series"
        :locale="locale"
        :height="220"
        :axis="metric === 'visibility' ? 'ratio' : 'position'"
        :unit="metric === 'visibility' ? percentSign(locale) : ''"
        :inverted="metric === 'averagePosition'"
        bridge-gaps
        :summary="
          t('sharePage.trendSummary', {
            metric: t(`sharePage.${metric}`),
            from: shareDay(from, locale),
            to: shareDay(to, locale),
          })
        "
        :end-label="false"
      />
      <table class="sr-only">
        <caption>
          {{
            t(`sharePage.${metric}`)
          }}
        </caption>
        <thead>
          <tr>
            <th scope="col">{{ t("sharePage.date") }}</th>
            <th scope="col">{{ t(`sharePage.${metric}`) }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="point in points" :key="point.date">
            <th scope="row">{{ shareDay(point.date, locale) }}</th>
            <td>{{ pointText(point.value) }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </RhCard>

  <div class="mt-5 grid gap-5 md:grid-cols-2">
    <RhCard class="min-w-0">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-[17px] font-medium text-fg">
          {{ t("sharePage.positions") }}
          <span v-if="data.asOf" class="ml-2 text-[13px] font-normal text-fg-2">
            {{ t("serp.overview.rankBucketsAsOf", { date: asOfDay }) }}
          </span>
        </h2>
        <p
          v-if="hasPositions && data.distribution.previous"
          class="flex gap-4 text-[13px] text-fg-2"
          aria-hidden="true"
        >
          <span class="flex items-center gap-1.5">
            <span class="size-2.5 rounded-[3px] bg-blue" />
            {{ t("sharePage.now") }}
          </span>
          <span class="flex items-center gap-1.5">
            <span class="size-2.5 rounded-[3px] bg-grey-series" />
            {{ t("sharePage.before") }}
          </span>
        </p>
      </div>
      <p v-if="!hasPositions" class="mt-3 text-sm text-fg-2">
        {{ empty }}
      </p>
      <ul v-else class="mt-1">
        <li v-for="row in distribution" :key="row.key" :class="BAR_ROW">
          <span class="text-fg">{{
            t(`sharePage.range.${row.key}`, {
              depth:
                row.key === "unranked"
                  ? (data.distribution.checkedDepth ?? data.measurementDepth)
                  : data.measurementDepth,
            })
          }}</span>
          <span class="flex flex-col gap-1">
            <RhMeter :pct="row.nowPct" />
            <RhMeter
              v-if="row.before !== null"
              :pct="row.beforePct"
              color="grey"
            />
          </span>
          <span class="min-w-12 text-right text-fg">
            <span v-if="row.before !== null" class="sr-only">
              {{ t("sharePage.now") }}
            </span>
            {{ row.now }}
            <span v-if="row.before !== null" class="text-fg-2">
              <span aria-hidden="true">/</span>
              <span class="sr-only">{{ t("sharePage.before") }}</span>
              {{ row.before }}
            </span>
          </span>
        </li>
      </ul>
    </RhCard>

    <RhCard class="min-w-0">
      <h2 class="mb-1 text-[17px] font-medium text-fg">
        {{ t("sharePage.competitors") }}
      </h2>
      <p v-if="data.asOf" class="text-[13px] text-fg-2">
        {{ t("serp.overview.rankBucketsAsOf", { date: asOfDay }) }}
      </p>
      <p v-if="competitors.length === 0" class="mt-2 text-sm text-fg-2">
        {{ empty }}
      </p>
      <ul v-else>
        <li v-for="row in competitors" :key="row.domain" :class="BAR_ROW">
          <span
            class="wrap-anywhere text-fg"
            :class="row.isOwn ? 'font-semibold' : ''"
            >{{ row.domain }}</span
          >
          <RhMeter :pct="row.pct" :color="row.isOwn ? 'blue' : 'orange'" />
          <span class="min-w-12 text-right text-fg">{{
            row.visibility === null
              ? unknownRankLabel(t)
              : percent(row.visibility)
          }}</span>
        </li>
      </ul>
    </RhCard>
  </div>

  <div class="mt-5 grid gap-5 md:grid-cols-2">
    <ShareMovers
      :title="t('sharePage.winners')"
      :rows="data.winners"
      :as-of="data.winnersAsOf"
    />
    <ShareMovers
      :title="t('sharePage.losers')"
      :rows="data.losers"
      :as-of="data.losersAsOf"
    />
  </div>
</template>
