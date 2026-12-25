<script setup lang="ts">
import { RATING_TEXT } from "~/utils/audit-overview";
import { STATUS_SERIES } from "~/utils/onpage-section";
import { formatAxisDay, formatShortDay, listDays } from "~/utils/rh-chart";
import { shareDay, sharePeriod } from "~/utils/share-view";
import { scoreRating } from "~~/shared/utils/lighthouse";
import { localeTag, percentSign } from "~~/shared/utils/locale-tag";
import {
  deltaTone,
  formatCountDelta,
  formatPointDelta,
} from "~~/shared/utils/rh-delta";

import type { RhKpiItem } from "~/utils/rh-types";
import type { ShareFigure, ShareOnpageData } from "~~/shared/types/share";

const props = defineProps<{
  data: ShareOnpageData;
  from: string;
  to: string;
  updatedAt: string | null;
}>();

const { t, locale } = useI18n();

const number = (value: number) =>
  value.toLocaleString(localeTag(locale.value), { maximumFractionDigits: 1 });

const empty = computed(() => {
  const d = props.data;
  return (
    [d.pagesLive, d.httpErrors, d.cwvGoodPct, d.sitemapCoveragePct].every(
      (figure) => figure.value === null,
    ) &&
    !d.lighthouse &&
    [d.status, d.cwv, d.problems, d.sitemaps].every((list) => list.length === 0)
  );
});

const difference = ({ compared, previous }: ShareFigure) =>
  compared === null || previous === null ? null : compared - previous;

const countTile = (
  key: string,
  figure: ShareFigure,
  format: (delta: number) => string,
  lowerIsBetter = false,
): RhKpiItem => {
  const delta = difference(figure);
  return {
    key,
    label: t(`sharePage.${key}`),
    value: figure.value === null ? "—" : number(figure.value),
    change: delta === null ? null : format(delta),
    tone: deltaTone(delta, { lowerIsBetter, digits: 0 }),
  };
};

const shareTile = (key: string, figure: ShareFigure): RhKpiItem => {
  const delta = difference(figure);
  return {
    key,
    label: t(`sharePage.${key}`),
    value: figure.value === null ? "—" : number(figure.value),
    unit: figure.value === null ? undefined : "%",
    change: delta === null ? null : formatPointDelta(t, delta, locale.value),
    tone: deltaTone(delta),
  };
};

const tiles = computed(() => [
  countTile("pagesLive", props.data.pagesLive, (delta) =>
    formatCountDelta(delta, locale.value),
  ),
  countTile(
    "httpErrors",
    props.data.httpErrors,
    (delta) =>
      delta === 0
        ? "±0"
        : t(delta < 0 ? "sharePage.fewer" : "sharePage.more", {
            value: number(Math.abs(delta)),
          }),
    true,
  ),
  shareTile("cwvGood", props.data.cwvGoodPct),
  shareTile("sitemapCoverage", props.data.sitemapCoveragePct),
]);

const scores = computed(() => {
  const run = props.data.lighthouse;
  if (!run) return [];
  return (
    ["performance", "accessibility", "bestPractices", "seo"] as const
  ).map((key) => {
    const score = run[key];
    return {
      key,
      label: t(`sharePage.score.${key}`),
      value: score === null ? "—" : String(score),
      valueClass: score === null ? undefined : RATING_TEXT[scoreRating(score)],
    };
  });
});

/* A series that never occurs is left out; three zeros everywhere are data. */
const statusSeries = computed(() => {
  const seen = STATUS_SERIES.filter((series) =>
    props.data.status.some((day) => day[series.key as "http3xx"] > 0),
  );
  return (seen.length > 0 ? seen : STATUS_SERIES).map((series) => ({
    key: series.key as "http3xx" | "http4xx" | "http5xx",
    color: series.color,
  }));
});
const latest = computed(() => props.data.status.at(-1));
/* The status history may reach less far back than the link's period. */
const statusRange = computed(() => {
  const first = props.data.status[0]?.date;
  return first && first > props.from
    ? sharePeriod(first, latest.value!.date, locale.value)
    : null;
});
const statusBars = computed(() => {
  const first = props.data.status[0]?.date;
  if (!first) return [];
  const byDate = new Map(props.data.status.map((day) => [day.date, day]));
  return listDays(first, latest.value!.date).map((date) => {
    const day = byDate.get(date);
    const name = formatAxisDay(date, locale.value);
    return {
      key: date,
      label: formatShortDay(date, locale.value),
      text: day
        ? `${name}: ${statusSeries.value
            .map(({ key }) => `${number(day[key])} ${key.replace("http", "")}`)
            .join(", ")}`
        : `${name}: ${t("sharePage.noRollup")}`,
      values: day ? statusSeries.value.map(({ key }) => day[key]) : null,
    };
  });
});

const cwvSeries = computed(() => [
  {
    key: "cwv",
    name: t("sharePage.cwvShare"),
    color: "blue" as const,
    points: props.data.cwv.map((point) => ({
      date: point.date,
      value: point.goodPct,
    })),
  },
]);

const problems = computed(() => {
  const most = Math.max(1, ...props.data.problems.map((row) => row.pages));
  return props.data.problems.map((row) => ({
    ...row,
    pct: (row.pages / most) * 100,
  }));
});

const STATE_TONE = { ok: "ok", warning: "warn", error: "bad" } as const;
const sitemaps = computed(() =>
  props.data.sitemaps.map((sitemap) => {
    const failed = sitemap.state === "error";
    const date = sitemap.readOn
      ? formatShortDay(sitemap.readOn.slice(0, 10), locale.value)
      : null;
    /* A failed fetch was not "read", and has no URL count worth printing. */
    const day = date && !failed ? t("sharePage.readOn", { date }) : date;
    const first = failed
      ? t("sharePage.fetchFailed")
      : t("sharePage.urlCount", { count: number(sitemap.urls) }, sitemap.urls);
    return {
      ...sitemap,
      secondary: [first, day].filter(Boolean).join(" · "),
      tone: STATE_TONE[sitemap.state],
    };
  }),
);

const ROW =
  "flex items-center gap-3 border-b border-line-soft py-2.5 text-sm last:border-b-0";
</script>

<template>
  <ShareHeading :title="t('sharePage.area.onpage')">
    <RhChip v-if="updatedAt">
      {{ t("sharePage.asOf", { date: shareDay(updatedAt, locale) }) }}
    </RhChip>
    <RhChip v-if="data.comparedOn">
      {{
        t("sharePage.comparedOn", { date: shareDay(data.comparedOn, locale) })
      }}
    </RhChip>
  </ShareHeading>

  <RhCard v-if="empty">
    <p class="text-sm text-fg-2">{{ t("sharePage.noData") }}</p>
  </RhCard>

  <template v-else>
    <RhDetailKpiStrip fit :items="tiles" />

    <div class="mt-6 mb-2 flex flex-wrap items-baseline gap-x-3">
      <h2 class="text-[17px] font-medium text-fg">
        {{ t("sharePage.lighthouse") }}
      </h2>
      <p v-if="data.lighthouse" class="text-[13px] text-fg-2">
        {{ t(`sharePage.device.${data.lighthouse.device}`) }} ·
        {{ shareDay(data.lighthouse.measuredOn, locale) }}
      </p>
    </div>
    <RhCard v-if="scores.length === 0">
      <p class="text-sm text-fg-2">{{ t("sharePage.noData") }}</p>
    </RhCard>
    <RhDetailKpiStrip v-else fit :cells="scores.length">
      <template #cells>
        <RhKpi
          v-for="score in scores"
          :key="score.key"
          :label="score.label"
          :value="score.value"
          :value-class="score.valueClass"
        />
      </template>
    </RhDetailKpiStrip>

    <div class="mt-5 grid gap-5 md:grid-cols-2">
      <RhCard class="min-w-0">
        <h2 class="text-[17px] font-medium text-fg">
          {{ t("sharePage.statusTitle") }}
        </h2>
        <p v-if="statusRange" class="mt-1 text-[13px] text-fg-2">
          {{ statusRange }}
        </p>
        <p v-if="statusBars.length === 0" class="mt-3 text-sm text-fg-2">
          {{ t("sharePage.noData") }}
        </p>
        <div v-else class="mt-3">
          <RhStackedBarChart
            :categories="statusBars"
            :series="statusSeries"
            :summary="t('sharePage.statusTitle')"
            :locale="locale"
            :height="196"
          />
          <ul class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-fg-2">
            <li
              v-for="series in statusSeries"
              :key="series.key"
              class="flex items-center gap-1.5"
            >
              <span
                class="size-2.5 rounded-[3px]"
                :class="{
                  'bg-grey-series': series.color === 'grey',
                  'bg-orange': series.color === 'orange',
                  'bg-red': series.color === 'red',
                }"
                aria-hidden="true"
              />
              {{ t(`sharePage.status.${series.key}`) }} ·
              {{ number(latest![series.key]) }}
            </li>
          </ul>
        </div>
      </RhCard>

      <RhCard class="min-w-0">
        <h2 class="mb-3 text-[17px] font-medium text-fg">
          {{ t("sharePage.cwvTitle") }}
        </h2>
        <p v-if="data.cwv.length === 0" class="text-sm text-fg-2">
          {{ t("sharePage.noData") }}
        </p>
        <template v-else>
          <RhLineChart
            :start-date="data.cwv[0]!.date"
            :end-date="data.cwv.at(-1)!.date"
            :series="cwvSeries"
            :locale="locale"
            :height="196"
            axis="ratio"
            :unit="percentSign(locale)"
            :summary="t('sharePage.cwvTitle')"
            :end-label="false"
          />
          <table class="sr-only">
            <caption>
              {{
                t("sharePage.cwvTitle")
              }}
            </caption>
            <thead>
              <tr>
                <th scope="col">{{ t("sharePage.date") }}</th>
                <th scope="col">{{ t("sharePage.cwvShare") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="point in data.cwv" :key="point.date">
                <th scope="row">{{ shareDay(point.date, locale) }}</th>
                <td>{{ number(point.goodPct) }}{{ percentSign(locale) }}</td>
              </tr>
            </tbody>
          </table>
        </template>
      </RhCard>
    </div>

    <div class="mt-5 grid gap-5 md:grid-cols-2">
      <RhCard class="min-w-0">
        <h2 class="mb-1 text-[17px] font-medium text-fg">
          {{ t("sharePage.problemsTitle") }}
        </h2>
        <p v-if="problems.length === 0" class="mt-2 text-sm text-fg-2">
          <!-- With pages known, an empty list means that none has one. -->
          {{
            t(
              data.pagesLive.value === null
                ? "sharePage.noData"
                : "sharePage.noProblems",
            )
          }}
        </p>
        <ul v-else>
          <li v-for="row in problems" :key="row.key" :class="ROW">
            <span class="min-w-0 flex-1 text-fg">
              {{ t(`sharePage.problem.${row.key}`) }}
            </span>
            <span class="w-16 shrink-0 sm:w-[104px]">
              <RhMeter :pct="row.pct" color="orange" />
            </span>
            <span class="min-w-16 text-right text-fg">
              {{
                t(
                  "sharePage.pageCount",
                  { count: number(row.pages) },
                  row.pages,
                )
              }}
            </span>
          </li>
        </ul>
      </RhCard>

      <RhCard class="min-w-0">
        <h2 class="mb-1 text-[17px] font-medium text-fg">
          {{ t("sharePage.sitemaps") }}
        </h2>
        <p v-if="sitemaps.length === 0" class="mt-2 text-sm text-fg-2">
          {{ t("sharePage.noData") }}
        </p>
        <ul v-else>
          <li v-for="sitemap in sitemaps" :key="sitemap.path" :class="ROW">
            <span class="min-w-0 flex-1">
              <span class="block font-mono wrap-anywhere text-fg">
                {{ sitemap.path }}
              </span>
              <span class="block text-[13px] text-fg-2">
                {{ sitemap.secondary }}
              </span>
            </span>
            <RhChip :tone="sitemap.tone">
              {{ t(`sharePage.sitemapState.${sitemap.state}`) }}
            </RhChip>
          </li>
        </ul>
      </RhCard>
    </div>
  </template>
</template>
