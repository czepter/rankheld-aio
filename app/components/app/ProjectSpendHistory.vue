<script setup lang="ts">
/* The cost of a project over time: the days of a period as bars, the period
   against the one before and the split by feature. Booked amounts only; the
   running month against its limit is the card above. */
import { computed, ref } from "vue";

import { formatUtcDay } from "~/utils/money";
import type {
  ProjectSpendHistory,
  ProjectSpendPeriod,
} from "~~/shared/types/spend";

const props = defineProps<{ projectId: string }>();

const { t, locale } = useI18n();
const { usd, count, units } = useMoney();

const period = ref<ProjectSpendPeriod>("month");
const periods = computed(() => [
  { value: "month", label: t("cost.project.history.month") },
  { value: "90d", label: t("cost.project.history.quarter") },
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

const amounts = computed(() => shown.value?.amountsVisible ?? false);
const nothing = computed(
  () => !!shown.value && shown.value.features.length === 0,
);

const total = computed(() =>
  amounts.value ? usd(shown.value!.totalUsd) : units(shown.value?.calls ?? 0),
);

/** Change against the period before, as a sentence part; null when unknown. */
const comparison = computed(() => {
  const current = shown.value;
  const previous = current?.previous;
  if (!current || !previous) return null;
  const was = amounts.value ? usd(previous.totalUsd) : units(previous.calls);
  return t(
    current.period === "month"
      ? "cost.project.history.previousMonth"
      : "cost.project.history.previousQuarter",
    { value: was },
  );
});

const showRecorded = computed(
  () =>
    !!shown.value?.recordedSince &&
    shown.value.recordedSince > shown.value.since,
);

const bars = computed(() => {
  const current = shown.value;
  if (!current) return [];
  const value = (day: ProjectSpendHistory["days"][number]) =>
    amounts.value ? (day.usd ?? 0) : day.calls;
  const top = Math.max(...current.days.map(value), 0);
  /* A month fits every day; a quarter names every seventh. */
  const step = current.days.length > 31 ? 7 : 1;
  return current.days.map((day, index) => {
    const [, month, date] = day.day.split("-").map(Number);
    const shownDate = formatUtcDay(day.day, locale.value);
    return {
      day: day.day,
      height: top > 0 ? (value(day) / top) * 100 : 0,
      label:
        (current.days.length - 1 - index) % step === 0
          ? step === 1
            ? `${date}.`
            : `${date}.${month}.`
          : "",
      title: amounts.value
        ? t("cost.project.history.dayAmount", {
            date: shownDate,
            amount: usd(day.usd),
            calls: count(day.calls),
          })
        : t("cost.project.history.dayCalls", {
            date: shownDate,
            calls: count(day.calls),
          }),
    };
  });
});

const share = (amount: number | null, calls: number) => {
  const current = shown.value;
  if (!current) return 0;
  const whole = amounts.value ? (current.totalUsd ?? 0) : current.calls;
  const part = amounts.value ? (amount ?? 0) : calls;
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
};

const TH = "px-2 py-3 text-left text-[13px] font-medium text-fg-2";
const TD = "border-t border-line-soft px-2 py-3 text-sm text-fg";
const NUM = `${TD} text-right tabular-nums whitespace-nowrap`;
</script>

<template>
  <section>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="text-base font-medium text-fg">
        {{ t("cost.project.history.title") }}
      </h3>
      <RhSegmented
        v-model="period"
        :options="periods"
        :label="t('cost.project.history.periodLabel')"
      />
    </div>

    <div
      v-if="error"
      role="alert"
      class="mt-3 flex flex-wrap items-center gap-3 rounded-md bg-red-bg px-4 py-3 text-sm text-fg"
    >
      {{ t("cost.project.loadFailed") }}
      <RhButton variant="secondary" @click="refresh()">
        {{ t("cost.confirm.retry") }}
      </RhButton>
    </div>

    <div
      v-else-if="!shown"
      data-loading
      class="mt-3 h-56 animate-pulse rounded-xl bg-raised"
    />

    <RhCard v-else class="mt-3">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="text-[22px] font-medium text-fg">{{ total }}</span>
        <span v-if="comparison" class="text-sm text-fg-2">{{
          comparison
        }}</span>
        <span class="ml-auto text-sm text-fg-2">
          {{ t("cost.project.history.calls", { count: count(shown.calls) }) }}
          <template v-if="shown.cachedCalls > 0">
            ·
            {{
              t("cost.project.history.cached", {
                count: count(shown.cachedCalls),
              })
            }}
          </template>
        </span>
      </div>

      <p v-if="nothing" class="mt-4 text-sm text-fg-2">
        {{ t("cost.project.history.nothing") }}
      </p>

      <template v-else>
        <ul
          class="mt-5 flex items-end gap-1.5 max-sm:gap-0.5"
          :aria-label="t('cost.project.history.perDay')"
        >
          <li
            v-for="bar in bars"
            :key="bar.day"
            class="flex min-w-0 flex-1 flex-col items-center"
            :title="bar.title"
            :aria-label="bar.title"
          >
            <span class="flex h-24 w-full items-end">
              <span
                class="w-full rounded-t-[3px] bg-blue/70"
                :style="{ height: `${bar.height}%` }"
              />
            </span>
            <span
              class="mt-1 h-4 text-[11px] whitespace-nowrap text-fg-3"
              aria-hidden="true"
              >{{ bar.label }}</span
            >
          </li>
        </ul>

        <table class="mt-4 w-full">
          <thead>
            <tr>
              <th :class="TH">{{ t("cost.project.feature") }}</th>
              <th :class="[TH, 'text-right']">{{ t("cost.project.calls") }}</th>
              <th :class="[TH, 'text-right']">
                {{ t("cost.project.history.cache") }}
              </th>
              <th v-if="amounts" :class="[TH, 'text-right']">
                {{ t("cost.project.history.amount") }}
              </th>
              <th :class="[TH, 'text-right']">
                {{ t("cost.project.history.share") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shown.features" :key="row.feature">
              <td :class="TD">{{ featureLabel(row.feature) }}</td>
              <td :class="NUM">{{ count(row.calls) }}</td>
              <td :class="NUM">{{ count(row.cachedCalls) }}</td>
              <td v-if="amounts" :class="NUM">{{ usd(row.amountUsd) }}</td>
              <td :class="NUM">{{ share(row.amountUsd, row.calls) }} %</td>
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
