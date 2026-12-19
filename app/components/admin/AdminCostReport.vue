<script setup lang="ts">
/* The cost part of the admin DataForSEO page: totals, days, projects,
   features and the limit panel. */
import { computed, ref } from "vue";

import { formatUtcDay } from "~~/shared/utils/money";
import type {
  ProviderCostPeriod,
  ProviderCostProjectRow,
  ProviderCostsReport,
} from "~~/shared/types/provider-costs";

const { t, locale } = useI18n();
const { usd, count } = useMoney();

/* The server render needs the session cookie, or these answer 401. */
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const period = ref<ProviderCostPeriod>("month");
const periods = computed(() => [
  { value: "today", label: t("admin.costs.today") },
  { value: "month", label: t("admin.costs.month") },
  { value: "90d", label: t("admin.costs.quarter") },
]);

const {
  data: report,
  error,
  refresh,
} = await useAsyncData(
  "admin-provider-costs",
  () =>
    $fetch<ProviderCostsReport>("/api/admin/provider-costs", {
      query: { period: period.value },
      headers,
    }),
  { watch: [period] },
);

const { data: settings } = await useAsyncData("admin-cost-default-limit", () =>
  $fetch<{ values: Record<string, unknown> }>("/api/admin/settings", {
    headers,
  }),
);

const defaultLimitUsd = computed(() => {
  const value = settings.value?.values["spend.projectMonthlyDefaultUsd"];
  return typeof value === "number" ? value : null;
});

const tab = ref<"projects" | "features">("projects");
const editing = ref<ProviderCostProjectRow | null>(null);

async function onLimitSaved() {
  editing.value = null;
  await refresh();
}

const projects = computed(
  () => report.value?.projects.filter((row) => !row.deleted) ?? [],
);
const deleted = computed(
  () => report.value?.projects.find((row) => row.deleted) ?? null,
);

/** One column per feature any project was charged for, biggest first. */
const columns = computed(() => {
  const charged = new Set(
    (report.value?.projects ?? []).flatMap((row) =>
      row.byFeature.map((entry) => entry.feature),
    ),
  );
  return (report.value?.byFeature ?? []).filter((entry) =>
    charged.has(entry.feature),
  );
});

const featureLabel = (feature: string) => {
  const key = `cost.features.${feature}`;
  const label = t(key);
  return label === key ? feature : label;
};

const featureUsd = (row: ProviderCostProjectRow, feature: string) => {
  const entry = row.byFeature.find((item) => item.feature === feature);
  return entry ? usd(entry.chargedUsd) : "–";
};

const limitShare = (row: ProviderCostProjectRow) => {
  const limit = row.limit?.limitUsd ?? null;
  const spent = row.monthChargedUsd ?? 0;
  if (limit === null) return null;
  return limit > 0 ? Math.min(100, (spent / limit) * 100) : 100;
};

const totals = computed(() => {
  const rows = report.value?.byFeature ?? [];
  return {
    calls: rows.reduce((sum, row) => sum + row.calls, 0),
    cached: rows.reduce((sum, row) => sum + row.cachedCalls, 0),
  };
});

const chargedTo = computed(() =>
  t(
    deleted.value ? "admin.costs.chargedToDeleted" : "admin.costs.chargedTo",
    { count: projects.value.length },
    projects.value.length,
  ),
);

const instanceLine = computed(() => {
  const instance = report.value?.instance;
  if (!instance) return "";
  const day = instance.dailyLimitUsd;
  const month = instance.monthlyLimitUsd;
  return [
    t(day === null ? "admin.costs.todayOnly" : "admin.costs.todayOf", {
      spent: usd(instance.todayUsd),
      limit: usd(day),
    }),
    t(month === null ? "admin.costs.monthOnly" : "admin.costs.monthOf", {
      spent: usd(instance.monthUsd),
      limit: usd(month),
    }),
  ].join(" · ");
});

const bars = computed(() => {
  const days = report.value?.days ?? [];
  const top = Math.max(
    ...days.map((day) => Math.max(day.actualUsd, day.chargedUsd)),
    0,
  );
  const height = (value: number) => (top > 0 ? (value / top) * 100 : 0);
  /* A month fits every day; longer periods name every seventh. */
  const step = days.length > 31 ? 7 : 1;
  return days.map((day, index) => {
    const [, month, date] = day.day.split("-").map(Number);
    return {
      day: day.day,
      charged: height(day.chargedUsd),
      actual: height(day.actualUsd),
      label:
        (days.length - 1 - index) % step === 0
          ? step === 1
            ? `${date}.`
            : `${date}.${month}.`
          : "",
      title: t("admin.costs.dayTitle", {
        date: formatUtcDay(day.day, locale.value),
        charged: usd(day.chargedUsd),
        actual: usd(day.actualUsd),
      }),
    };
  });
});

const TH = "px-3 py-3 text-left text-[13px] font-medium text-fg-2";
const NUM = `${TH} text-right`;
const TD = "border-t border-line-soft px-3 py-3 text-sm text-fg";
const TD_NUM = `${TD} text-right tabular-nums whitespace-nowrap`;
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-4">
      <h1
        class="font-serif text-[31px] leading-tight font-normal tracking-[-0.015em] text-fg"
      >
        {{ t("admin.dataforseo.heading") }}
      </h1>
      <RhSegmented
        v-model="period"
        :options="periods"
        :label="t('admin.costs.periodLabel')"
      />
    </header>

    <div
      v-if="error"
      role="alert"
      class="flex flex-wrap items-center gap-3 rounded-md bg-red-bg px-4 py-3 text-sm text-fg"
    >
      {{ t("admin.costs.loadFailed") }}
      <RhButton variant="secondary" @click="refresh()">
        {{ t("cost.confirm.retry") }}
      </RhButton>
    </div>

    <div v-else-if="!report" class="h-40 animate-pulse rounded-xl bg-raised" />

    <template v-else>
      <RhCard>
        <dl class="grid gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          <div class="lg:pr-5">
            <dt class="text-[13px] text-fg-2">{{ t("admin.costs.actual") }}</dt>
            <dd class="mt-1 text-[22px] font-medium text-fg">
              {{ usd(report.actualUsd) }}
            </dd>
            <dd class="text-[13px] text-fg-3">
              {{
                t("admin.costs.unassigned", {
                  amount: usd(report.unassignedUsd),
                })
              }}
            </dd>
          </div>
          <div class="lg:border-l lg:border-line lg:px-5">
            <dt class="text-[13px] text-fg-2">
              {{ t("admin.costs.charged") }}
            </dt>
            <dd class="mt-1 text-[22px] font-medium text-fg">
              {{ usd(report.chargedUsd) }}
            </dd>
            <dd class="text-[13px] text-fg-3">{{ chargedTo }}</dd>
          </div>
          <div class="lg:border-l lg:border-line lg:px-5">
            <dt class="text-[13px] text-fg-2">{{ t("admin.costs.margin") }}</dt>
            <dd class="mt-1 text-[22px] font-medium text-fg">
              {{ usd(report.marginUsd) }}
            </dd>
          </div>
          <div class="lg:border-l lg:border-line lg:pl-5">
            <dt class="text-[13px] text-fg-2">
              {{ t("admin.costs.cacheHits") }}
            </dt>
            <dd class="mt-1 text-[22px] font-medium text-fg">
              {{ count(totals.cached) }}
            </dd>
            <dd class="text-[13px] text-fg-3">
              {{ t("admin.costs.ofCalls", { count: count(totals.calls) }) }}
            </dd>
          </div>
        </dl>
      </RhCard>

      <RhCard>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="text-[15px] font-medium text-fg">
            {{ t("admin.costs.perDay") }}
          </h2>
          <p class="text-[13.5px] text-fg-2">{{ instanceLine }}</p>
        </div>
        <div class="mt-4 flex justify-end gap-4 text-xs text-fg-2">
          <span class="flex items-center gap-1.5">
            <span class="size-2.5 rounded-[2px] bg-blue/45" />{{
              t("admin.costs.charged")
            }}
          </span>
          <span class="flex items-center gap-1.5">
            <span class="size-2.5 rounded-[2px] bg-blue/80" />{{
              t("admin.costs.chartActual")
            }}
          </span>
        </div>
        <ul
          class="mt-2 flex items-end gap-1.5 max-sm:gap-0.5"
          :aria-label="t('admin.costs.perDay')"
        >
          <li
            v-for="bar in bars"
            :key="bar.day"
            class="flex min-w-0 flex-1 flex-col items-center"
            :title="bar.title"
            :aria-label="bar.title"
          >
            <span class="flex h-20 w-full items-end gap-px">
              <span
                class="flex-1 rounded-t-[3px] bg-blue/45"
                :style="{ height: `${bar.charged}%` }"
              />
              <span
                class="flex-1 rounded-t-[3px] bg-blue/80"
                :style="{ height: `${bar.actual}%` }"
              />
            </span>
            <span
              class="mt-1 h-4 text-[11px] whitespace-nowrap text-fg-3"
              aria-hidden="true"
              >{{ bar.label }}</span
            >
          </li>
        </ul>
      </RhCard>

      <div class="flex gap-1 border-b border-line" role="tablist">
        <button
          v-for="name in ['projects', 'features'] as const"
          :key="name"
          type="button"
          role="tab"
          :aria-selected="tab === name"
          class="-mb-px cursor-pointer border-b-2 px-3 py-2 text-sm"
          :class="
            tab === name
              ? 'border-fg font-medium text-fg'
              : 'border-transparent text-fg-2 hover:text-fg'
          "
          @click="tab = name"
        >
          {{ t(`admin.costs.${name}`) }}
        </button>
      </div>

      <div class="overflow-x-auto rounded-xl bg-card px-1.5 shadow-card">
        <table v-if="tab === 'projects'" class="w-full min-w-[720px]">
          <thead>
            <tr>
              <th :class="TH">{{ t("admin.costs.project") }}</th>
              <th :class="NUM">{{ t("admin.costs.charged") }}</th>
              <th :class="TH">{{ t("admin.costs.monthLimit") }}</th>
              <th v-for="column in columns" :key="column.feature" :class="NUM">
                {{ featureLabel(column.feature) }}
              </th>
              <th :class="NUM">
                <span class="sr-only">{{ t("admin.costs.limit") }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in projects" :key="row.projectCuid!" data-project>
              <td :class="TD">{{ row.name }}</td>
              <td :class="TD_NUM">{{ usd(row.chargedUsd) }}</td>
              <td :class="TD">
                <span
                  v-if="limitShare(row) !== null"
                  class="flex items-center gap-2.5"
                >
                  <span
                    class="block h-1.5 w-36 overflow-hidden rounded-full bg-track max-lg:w-20"
                    aria-hidden="true"
                  >
                    <span
                      class="block h-full rounded-full"
                      :class="
                        (row.monthChargedUsd ?? 0) >= row.limit!.limitUsd!
                          ? 'bg-red'
                          : 'bg-blue'
                      "
                      :style="{ width: `${limitShare(row)}%` }"
                    />
                  </span>
                  <span class="text-[13px] whitespace-nowrap text-fg-2">
                    {{ usd(row.limit!.limitUsd) }}
                    <span
                      v-if="row.limit!.source === 'default'"
                      class="text-fg-3"
                      >{{ t("admin.costs.standard") }}</span
                    >
                  </span>
                </span>
                <span v-else class="text-[13px] text-fg-3">{{
                  t("admin.costs.noLimit")
                }}</span>
              </td>
              <td
                v-for="column in columns"
                :key="column.feature"
                :class="TD_NUM"
              >
                {{ featureUsd(row, column.feature) }}
              </td>
              <td :class="TD_NUM">
                <button
                  type="button"
                  class="cursor-pointer text-[13.5px] text-blue-ink underline underline-offset-2"
                  @click="editing = row"
                >
                  {{ t("admin.costs.limit") }}
                </button>
              </td>
            </tr>
            <tr v-if="deleted">
              <td :class="[TD, 'text-fg-2']">{{ t("admin.costs.deleted") }}</td>
              <td :class="TD_NUM">{{ usd(deleted.chargedUsd) }}</td>
              <td :class="[TD, 'text-fg-3']">–</td>
              <td
                v-for="column in columns"
                :key="column.feature"
                :class="TD_NUM"
              >
                {{ featureUsd(deleted, column.feature) }}
              </td>
              <td :class="TD" />
            </tr>
            <tr v-if="report.unassignedUsd > 0">
              <td :class="[TD, 'text-fg-2']">
                {{ t("admin.costs.unassignedRow") }}
              </td>
              <td :class="TD_NUM">–</td>
              <td :class="[TD, 'text-fg-3']">
                {{
                  t("admin.costs.actualIn", {
                    amount: usd(report.unassignedUsd),
                  })
                }}
              </td>
              <td
                v-for="column in columns"
                :key="column.feature"
                :class="TD_NUM"
              >
                –
              </td>
              <td :class="TD" />
            </tr>
            <tr v-if="report.projects.length" class="font-medium">
              <td :class="TD">{{ t("admin.costs.total") }}</td>
              <td :class="TD_NUM">{{ usd(report.chargedUsd) }}</td>
              <td :class="TD" />
              <td
                v-for="column in columns"
                :key="column.feature"
                :class="TD_NUM"
              >
                {{ usd(column.chargedUsd) }}
              </td>
              <td :class="TD" />
            </tr>
          </tbody>
        </table>

        <table v-else class="w-full min-w-[620px]">
          <thead>
            <tr>
              <th :class="TH">{{ t("admin.costs.feature") }}</th>
              <th :class="NUM">{{ t("admin.costs.actualShort") }}</th>
              <th :class="NUM">{{ t("admin.costs.charged") }}</th>
              <th :class="NUM">{{ t("admin.costs.margin") }}</th>
              <th :class="NUM">{{ t("admin.costs.calls") }}</th>
              <th :class="NUM">{{ t("admin.costs.cacheHits") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in report.byFeature" :key="row.feature">
              <td :class="TD">{{ featureLabel(row.feature) }}</td>
              <td :class="TD_NUM">{{ usd(row.actualUsd) }}</td>
              <td :class="TD_NUM">{{ usd(row.chargedUsd) }}</td>
              <td :class="TD_NUM">{{ usd(row.marginUsd) }}</td>
              <td :class="TD_NUM">{{ count(row.calls) }}</td>
              <td :class="TD_NUM">
                {{ row.cachedCalls ? count(row.cachedCalls) : "–" }}
              </td>
            </tr>
            <tr v-if="report.byFeature.length" class="font-medium">
              <td :class="TD">{{ t("admin.costs.total") }}</td>
              <td :class="TD_NUM">{{ usd(report.actualUsd) }}</td>
              <td :class="TD_NUM">{{ usd(report.chargedUsd) }}</td>
              <td :class="TD_NUM">{{ usd(report.marginUsd) }}</td>
              <td :class="TD_NUM">{{ count(totals.calls) }}</td>
              <td :class="TD_NUM">{{ count(totals.cached) }}</td>
            </tr>
          </tbody>
        </table>

        <p
          v-if="
            tab === 'projects'
              ? !report.projects.length && !report.unassignedUsd
              : !report.byFeature.length
          "
          class="border-t border-line-soft px-3 py-6 text-sm text-fg-2"
        >
          {{ t("admin.costs.nothing") }}
        </p>
        <p
          v-if="report.recordedSince"
          class="border-t border-line px-3 py-3 text-[13.5px] text-fg-2"
        >
          {{
            t("admin.costs.since", {
              date: formatUtcDay(report.recordedSince, locale),
            })
          }}
        </p>
      </div>
    </template>

    <AdminSpendLimitPanel
      :project="editing"
      :default-usd="defaultLimitUsd"
      @close="editing = null"
      @saved="onLimitSaved"
    />
  </div>
</template>
