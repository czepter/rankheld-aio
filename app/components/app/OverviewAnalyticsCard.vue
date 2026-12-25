<script setup lang="ts">
import type { AnalyticsSummary } from "~/utils/analytics-types";
import {
  analyticsKpis,
  backfillProgress,
  formatCount,
  formatDayMonth,
  sessionPoints,
  trafficWords,
} from "~/utils/analytics-ui";
import { DELTA_TONE_CLASS } from "~~/shared/utils/rh-delta";

/**
 * Organic visitors on the project overview, from the stored days of the last
 * 28 days. Reads the archive only, so a source that is down leaves it intact.
 */
const props = defineProps<{ projectId: string }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const access = useAnalyticsAccess(() => props.projectId);

const { data, error } = await useAsyncData(
  `overview-page:${props.projectId}:analytics`,
  async () => {
    await access.ready;
    if (!access.visible.value) return null;
    return $fetch<AnalyticsSummary>(
      `/api/projects/${encodeURIComponent(props.projectId)}/analytics/summary`,
      { headers },
    );
  },
);

const settingsPath = localePath(
  `/project/${props.projectId}/settings/analytics`,
);
const reportPath = localePath(`/project/${props.projectId}/analytics`);

/* Without a source on this installation there is nothing to offer. */
const visible = computed(
  () =>
    access.visible.value &&
    (!data.value || data.value.configured || !!data.value.provider),
);
const canConnect = computed(() => data.value?.access.canConnect ?? false);
const summary = computed(() => (data.value?.provider ? data.value : null));
const filled = computed(() => (summary.value?.hasData ? summary.value : null));
const source = computed(() => summary.value?.providerName ?? "");

const comparable = computed(
  () =>
    !!filled.value &&
    filled.value.dataFrom <= filled.value.previousRange.startDate,
);
const kpis = computed(() =>
  filled.value
    ? analyticsKpis(
        t,
        { ...filled.value, comparable: comparable.value },
        { revenue: true, locale: locale.value },
      )
    : [],
);

const reauth = computed(() => summary.value?.status === "reauth");
const disconnected = computed(() => summary.value?.disconnectedAt ?? null);
const running = computed(
  () =>
    !reauth.value &&
    !disconnected.value &&
    ["queued", "running"].includes(summary.value?.backfillStatus ?? ""),
);
const progress = computed(() =>
  backfillProgress(filled.value?.dataThrough ?? null, 14),
);
const stale = computed(
  () =>
    !reauth.value &&
    !disconnected.value &&
    !running.value &&
    !!summary.value?.stale,
);
const summarised = computed(() => {
  const notes = summary.value?.notes;
  return !!notes && (notes.thresholded || notes.otherRow || notes.sampled);
});
const asOf = computed(() =>
  filled.value
    ? t("analyticsUi.connected.asOf", {
        date: formatDayMonth(filled.value.dataThrough, locale.value),
      })
    : "",
);

const chart = computed(() => {
  const value = filled.value;
  if (!value) return null;
  const name = t(trafficWords(value.provider).sessions);
  return {
    name,
    startDate: value.range.startDate,
    endDate: value.range.endDate,
    series: [
      {
        key: "sessions",
        name,
        color: "blue" as const,
        points: sessionPoints(value.range, value.dataFrom, value.series),
      },
    ],
  };
});
</script>

<template>
  <div v-if="visible" data-overview-analytics>
    <RhCard v-if="error" :title="t('analyticsUi.title')">
      <p class="mt-4 text-sm text-fg-2">
        {{ t("analyticsUi.common.loadFailed") }}
      </p>
    </RhCard>

    <div
      v-else-if="data && !data.provider"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-blue/10 px-[22px] py-4"
    >
      <p class="text-[15px] text-fg">
        {{ t("analyticsUi.card.notConnected") }}
      </p>
      <AppCapabilityGate
        v-if="canConnect"
        capability="google.connect"
        :label="t('analyticsUi.common.connect')"
      >
        <Button as="a" size="sm" :href="settingsPath">
          {{ t("analyticsUi.common.connect") }}
        </Button>
      </AppCapabilityGate>
    </div>

    <RhCard
      v-else-if="summary"
      :title="t('analyticsUi.title')"
      :subtitle="t('analyticsUi.card.subtitle', { source })"
    >
      <template #actions>
        <RhChip v-if="disconnected" tone="warn">
          {{
            t("analyticsUi.connected.disconnectedSince", {
              date: formatDayMonth(disconnected, locale),
            })
          }}
        </RhChip>
        <RhChip v-else-if="running" tone="blue">
          {{ t("analyticsUi.card.running") }}
        </RhChip>
        <RhChip v-else-if="reauth && filled" tone="warn">{{ asOf }}</RhChip>
        <span v-else-if="filled" class="text-[13.5px] text-fg-2">
          {{ asOf }}
        </span>
        <NuxtLink :to="reportPath" class="rh-link text-[13.5px]">
          {{ t("analyticsUi.common.open") }}
        </NuxtLink>
      </template>

      <div
        v-if="reauth"
        class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-bg px-3.5 py-2.5"
      >
        <p class="text-sm text-amber">
          {{ t("analyticsUi.connected.expired") }}.
        </p>
        <NuxtLink v-if="canConnect" :to="settingsPath" class="rh-link text-sm">
          {{ t("analyticsUi.connected.reconnect") }}
        </NuxtLink>
      </div>
      <div
        v-else-if="stale"
        class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-bg px-3.5 py-2.5"
      >
        <p class="text-sm text-amber">
          {{ t("analyticsUi.connected.syncFailed") }}
        </p>
        <NuxtLink :to="settingsPath" class="rh-link text-sm">
          {{ t("analyticsUi.card.history") }}
        </NuxtLink>
      </div>

      <div v-if="running" class="mt-4">
        <div class="flex items-baseline justify-between gap-4 text-sm">
          <p class="text-fg">
            {{
              t("analyticsUi.card.months", {
                loaded: progress.loaded,
                total: progress.total,
              })
            }}
          </p>
          <p class="text-fg-2 tabular-nums">{{ progress.percent }} %</p>
        </div>
        <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-raised">
          <div
            class="h-full bg-blue"
            :style="{ width: `${progress.percent}%` }"
          />
        </div>
      </div>

      <div
        v-if="filled && chart"
        class="mt-4 grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_360px]"
      >
        <RhLineChart
          class="min-w-0"
          :start-date="chart.startDate"
          :end-date="chart.endDate"
          :series="chart.series"
          :summary="chart.name"
          :height="170"
          axis="count"
          :format="(value: number) => formatCount(value, locale)"
        />
        <dl class="divide-y divide-line-soft">
          <div
            v-for="kpi in kpis"
            :key="kpi.key"
            class="flex items-baseline gap-3 py-2.5 text-sm"
          >
            <dt class="min-w-0 flex-1 text-fg-2">{{ kpi.label }}</dt>
            <dd class="text-fg tabular-nums">
              {{ kpi.value
              }}<template v-if="kpi.unit"> {{ kpi.unit }}</template>
            </dd>
            <dd
              v-if="kpi.change"
              class="w-[84px] text-right text-[13px]"
              :class="DELTA_TONE_CLASS[kpi.tone]"
            >
              {{ kpi.change }}
            </dd>
          </div>
        </dl>
      </div>
      <p v-else-if="!running" class="mt-4 text-sm text-fg-2">
        {{ t("analyticsUi.common.noData") }}
      </p>

      <p v-if="filled && !comparable" class="mt-3 text-[13px] text-fg-2">
        {{ t("analyticsUi.card.comparison") }}
      </p>
      <p v-if="summarised" class="mt-3 text-[13px] text-amber">
        {{ t("analyticsUi.connected.summarised", { source: "Analytics" }) }}
      </p>
    </RhCard>
  </div>
</template>
