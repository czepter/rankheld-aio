<script setup lang="ts">
/* How much a project was used over time, in units: per day or running up over
   the month, or per month, split by feature, with the period before beside
   it. Booked units only; the running month against its limit is the card
   above. */
import { computed, ref } from "vue";

import { formatUtcDay } from "~~/shared/utils/money";
import {
  featureColors,
  runningTotal,
  type SpendColumn,
} from "~/utils/spend-chart";
import type {
  ProjectSpendHistory,
  ProjectSpendPeriod,
} from "~~/shared/types/spend";

const props = defineProps<{ projectId: string }>();

const { t, locale } = useI18n();
const { count, units } = useMoney();

const period = ref<ProjectSpendPeriod>("month");
const view = ref<"days" | "cumulative">("days");

const periods = computed(() => [
  { value: "month", label: t("cost.project.history.month") },
  { value: "90d", label: t("cost.project.history.quarter") },
  { value: "months", label: t("cost.project.history.months") },
]);
const views = computed(() => [
  { value: "days", label: t("cost.project.history.perDay") },
  { value: "cumulative", label: t("cost.project.history.cumulative") },
]);

const {
  data: history,
  error,
  refresh,
} = useAsyncData(
  () => `project-spend-history:${props.projectId}:${period.value}`,
  () =>
    $fetch<ProjectSpendHistory>(
      `/api/projects/${encodeURIComponent(props.projectId)}/spend-history`,
      { query: { period: period.value } },
    ),
  { server: false, lazy: true, watch: [period] },
);

/* A period that was switched to shows the old one until the new one is there,
   so the section does not collapse and grow back. */
const shown = computed(() =>
  history.value?.period === period.value ? history.value : null,
);

const featureLabel = (feature: string) => {
  const key = `cost.features.${feature}`;
  const label = t(key);
  return label === key ? feature : label;
};

const nothing = computed(() => !!shown.value && shown.value.calls === 0);
const byMonths = computed(() => period.value === "months");
const cumulative = computed(
  () => !byMonths.value && view.value === "cumulative",
);

const series = computed(() => {
  const features = shown.value?.features ?? [];
  const colors = featureColors(features.map((row) => row.feature));
  return features.map((row) => ({
    feature: row.feature,
    label: featureLabel(row.feature),
    color: colors[row.feature]!,
  }));
});
const colorOf = (feature: string) =>
  series.value.find((entry) => entry.feature === feature)?.color;

const format = (options: Intl.DateTimeFormatOptions, day: string) =>
  new Intl.DateTimeFormat(locale.value, {
    ...options,
    timeZone: "UTC",
  }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));

const monthShort = (month: string) =>
  format({ month: "short" }, `${month}-01`).replace(/\.$/, "");
const monthLong = (month: string) =>
  format({ month: "long", year: "numeric" }, `${month}-01`);

/** Units of the period before over the same span. */
const previousCalls = computed(() =>
  (shown.value?.features ?? []).reduce(
    (total, row) => total + row.previousCalls,
    0,
  ),
);

const heading = computed(() => units(shown.value?.calls ?? 0));

/** Change against the period before, as a sentence part; null when unknown. */
const comparison = computed(() => {
  const current = shown.value;
  if (!current) return null;
  if (current.period === "months") {
    const first = current.months[0];
    const last = current.months.at(-1);
    return first && last && first !== last
      ? t("cost.project.history.monthsRange", {
          from: monthLong(first.month),
          to: monthLong(last.month),
        })
      : null;
  }
  if (previousCalls.value === 0) return null;
  const value = units(previousCalls.value);
  if (current.period === "month") {
    return t("cost.project.history.previousMonth", {
      day: Math.min(
        Number(current.until.slice(8)),
        current.previousDays.length,
      ),
      value,
    });
  }
  return t("cost.project.history.previousQuarter", { value });
});

const columns = computed<SpendColumn[]>(() => {
  const current = shown.value;
  if (!current) return [];
  if (current.period === "months") {
    return current.months.map((entry) => ({
      key: entry.month,
      label: monthShort(entry.month),
      title: monthLong(entry.month),
      calls: entry.calls,
      byFeature: entry.byFeature,
    }));
  }
  /* A month fits a label every few days; a quarter names every seventh. */
  const step =
    current.days.length > 62
      ? 7
      : current.days.length > 20
        ? 3
        : current.days.length > 10
          ? 2
          : 1;
  return current.days.map((entry, index) => {
    const [, month, date] = entry.day.split("-").map(Number);
    const named = (current.days.length - 1 - index) % step === 0;
    return {
      key: entry.day,
      label: !named
        ? ""
        : current.days.length > 62
          ? `${date}.${month}.`
          : `${date}.`,
      title: format(
        { weekday: "short", day: "numeric", month: "short" },
        entry.day,
      ),
      calls: entry.calls,
      byFeature: entry.byFeature,
    };
  });
});

const curve = computed(() => {
  const current = shown.value;
  if (!current || current.period === "months") return null;
  const isMonth = current.period === "month";
  const length = isMonth
    ? new Date(
        Date.UTC(
          Number(current.until.slice(0, 4)),
          Number(current.until.slice(5, 7)),
          0,
        ),
      ).getUTCDate()
    : current.days.length;
  const marks = isMonth
    ? [1, 5, 10, 15, 20, 25, length]
    : [0, 15, 30, 45, 60, 75, 89].map((index) => index + 1);
  return {
    length,
    current: runningTotal(current.days.map((entry) => entry.calls)),
    previous: runningTotal(current.previousDays.map((entry) => entry.calls)),
    forecast: current.forecast,
    previousLabel: t(
      isMonth
        ? "cost.project.history.previousLine"
        : "cost.project.history.previousLineQuarter",
    ),
    ticks: marks
      .filter((mark) => mark <= length)
      .map((mark) => {
        const day = current.days[mark - 1]?.day;
        const [, month, date] = (day ?? "0-0-0").split("-").map(Number);
        return {
          index: mark - 1,
          label: isMonth ? `${mark}.` : `${date}.${month}.`,
        };
      }),
  };
});

const showRecorded = computed(
  () =>
    !!shown.value?.recordedSince &&
    shown.value.recordedSince > shown.value.since,
);

const share = (calls: number) => {
  const whole = shown.value?.calls ?? 0;
  return whole > 0 ? Math.round((calls / whole) * 100) : 0;
};

const previousHeader = computed(() =>
  t(
    shown.value?.period === "month"
      ? "cost.project.history.previousLine"
      : "cost.project.history.previousLineQuarter",
  ),
);

const TH = "px-2 py-3 text-left max-sm:px-1 text-[13px] font-medium text-fg-2";
const TD =
  "border-t border-line-soft px-2 max-sm:px-1 py-3 text-sm max-sm:text-[13px] text-fg";
const NUM = `${TD} text-right tabular-nums whitespace-nowrap`;
</script>

<template>
  <section>
    <h3 class="text-base font-medium text-fg">
      {{ t("cost.project.history.title") }}
    </h3>

    <div
      v-if="error"
      role="alert"
      class="mt-3 flex flex-wrap items-center gap-3 rounded-md bg-red-bg px-4 py-3 text-sm max-sm:text-[13px] text-fg"
    >
      {{ t("cost.project.loadFailed") }}
      <RhButton variant="secondary" @click="refresh()">
        {{ t("cost.confirm.retry") }}
      </RhButton>
    </div>

    <div
      v-else-if="!shown"
      data-loading
      class="mt-3 h-72 animate-pulse rounded-xl bg-raised"
    />

    <RhCard v-else class="mt-3">
      <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span class="text-[22px] font-medium text-fg">{{ heading }}</span>
          <span v-if="comparison" class="text-sm text-fg-2">{{
            comparison
          }}</span>
        </div>
        <div class="flex flex-wrap items-center gap-2.5">
          <RhSegmented
            v-if="!byMonths"
            v-model="view"
            :options="views"
            :label="t('cost.project.history.viewLabel')"
          />
          <RhSegmented
            v-model="period"
            :options="periods"
            :label="t('cost.project.history.periodLabel')"
          />
        </div>
      </div>

      <p v-if="nothing" class="mt-6 mb-4 text-sm text-fg-2">
        {{ t("cost.project.history.nothing") }}
      </p>

      <template v-else>
        <div class="mt-5">
          <AppProjectSpendCurve
            v-if="cumulative && curve"
            :current="curve.current"
            :previous="curve.previous"
            :length="curve.length"
            :forecast="curve.forecast"
            :ticks="curve.ticks"
            :previous-label="curve.previousLabel"
            :forecast-label="t('cost.project.history.forecast')"
            :label="t('cost.project.history.cumulative')"
          />
          <AppProjectSpendBars
            v-else
            :columns="columns"
            :series="series"
            :label="t('cost.project.history.perDay')"
          />
        </div>

        <div v-if="byMonths" class="mt-3 overflow-x-auto">
          <table class="w-full">
            <thead>
              <tr>
                <th :class="[TH, 'pl-0']">{{ t("cost.project.feature") }}</th>
                <th
                  v-for="month in shown.months"
                  :key="month.month"
                  :class="[TH, 'text-right']"
                >
                  {{ monthShort(month.month) }}
                </th>
                <th :class="[TH, 'pr-0 text-right']">
                  {{ t("cost.project.history.whole") }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in shown.features" :key="row.feature">
                <td :class="[TD, 'pl-0 whitespace-nowrap']">
                  <span
                    class="mr-2.5 inline-block size-[9px] rounded-[3px]"
                    :style="{ backgroundColor: colorOf(row.feature) }"
                  />{{ featureLabel(row.feature) }}
                </td>
                <td
                  v-for="month in shown.months"
                  :key="month.month"
                  :class="NUM"
                >
                  {{ count(month.byFeature[row.feature] ?? 0) }}
                </td>
                <td :class="[NUM, 'pr-0']">{{ count(row.calls) }}</td>
              </tr>
              <tr>
                <td :class="[TD, 'pl-0 font-medium']">
                  {{ t("cost.project.history.total") }}
                </td>
                <td
                  v-for="month in shown.months"
                  :key="month.month"
                  :class="[NUM, 'font-medium']"
                >
                  {{ count(month.calls) }}
                </td>
                <td :class="[NUM, 'pr-0 font-medium']">
                  {{ count(shown.calls) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <table v-else class="mt-3 w-full">
          <thead>
            <tr>
              <th :class="[TH, 'pl-0']">{{ t("cost.project.feature") }}</th>
              <th :class="[TH, 'text-right']">
                {{ t("cost.project.history.units") }}
              </th>
              <th v-if="previousCalls > 0" :class="[TH, 'text-right']">
                {{ previousHeader }}
              </th>
              <th :class="[TH, 'pr-0 text-right']">
                {{ t("cost.project.history.share") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shown.features" :key="row.feature">
              <td :class="[TD, 'pl-0 whitespace-nowrap']">
                <span
                  class="mr-2.5 inline-block size-[9px] rounded-[3px]"
                  :style="{ backgroundColor: colorOf(row.feature) }"
                />{{ featureLabel(row.feature) }}
              </td>
              <td :class="NUM">{{ count(row.calls) }}</td>
              <td v-if="previousCalls > 0" :class="[NUM, 'text-fg-2']">
                {{ count(row.previousCalls) }}
              </td>
              <td :class="[NUM, 'pr-0']">
                <span
                  class="mr-2.5 inline-block h-1.5 w-16 overflow-hidden rounded-full bg-track align-middle max-sm:hidden"
                  aria-hidden="true"
                >
                  <span
                    class="block h-full rounded-full"
                    :style="{
                      width: `${share(row.calls)}%`,
                      backgroundColor: colorOf(row.feature),
                    }"
                  />
                </span>
                {{ share(row.calls) }} %
              </td>
            </tr>
            <tr>
              <td :class="[TD, 'pl-0 font-medium']">
                {{ t("cost.project.history.total") }}
              </td>
              <td :class="[NUM, 'font-medium']">{{ count(shown.calls) }}</td>
              <td
                v-if="previousCalls > 0"
                :class="[NUM, 'font-medium text-fg-2']"
              >
                {{ count(previousCalls) }}
              </td>
              <td :class="[NUM, 'pr-0 font-medium']">100 %</td>
            </tr>
          </tbody>
        </table>
      </template>

      <p v-if="showRecorded" class="mt-3 text-[13px] text-fg-3">
        {{
          t("cost.project.history.recordedSince", {
            date: formatUtcDay(shown.recordedSince!, locale),
          })
        }}
      </p>
    </RhCard>
  </section>
</template>
