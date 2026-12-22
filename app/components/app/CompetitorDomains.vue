<script setup lang="ts">
import type { PaidEstimate } from "~/composables/usePaidAction";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { shortDay } from "~/utils/audit-results";
import { formatCount } from "~~/shared/utils/detail-format";
import { formatUsd, formatUsdMax } from "~~/shared/utils/money";
import { sectionState } from "~/utils/section-state";
import {
  DOMAIN_WATCH_INTERVALS,
  DOMAIN_WATCH_RUNS,
  type DomainWatchInterval,
} from "~~/shared/utils/domain-metrics";
import type {
  DomainAlert,
  DomainComparison,
  DomainMetric,
  DomainWatchEstimate,
  DomainWatchStatus,
} from "~~/shared/types/domain-metrics";

/* The own domain beside the competitors, and the watch on the own one. */
const props = defineProps<{
  projectId: string;
  /** Changes when competitors were added or removed. */
  competitorCount: number;
}>();

const { t, locale } = useI18n();
const { can } = useProjectCapabilities(() => props.projectId);
const labels = useRhListLabels();
const base = `/api/projects/${encodeURIComponent(props.projectId)}/domain-metrics`;

const comparison = useSectionResource<DomainComparison>(
  props.projectId,
  "domain-metrics/comparison",
);
const watched = useSectionResource<DomainWatchStatus>(
  props.projectId,
  "domain-metrics/watch",
);
watch(
  () => props.competitorCount,
  () => comparison.refresh(),
);

const comparisonState = computed(() =>
  comparison.data.value ? "ready" : sectionState(comparison.status.value, null),
);
const domains = computed(() => comparison.data.value?.domains ?? []);

/* ── Figures ─────────────────────────────────────────────────────────── */

type FigureKey =
  | "rank"
  | "backlinks"
  | "referringDomains"
  | "organicKeywords"
  | "estimatedTraffic";
const FIGURES: FigureKey[] = [
  "rank",
  "backlinks",
  "referringDomains",
  "organicKeywords",
  "estimatedTraffic",
];
const figure = (metric: DomainMetric | null, key: FigureKey) => {
  const value = metric?.[key];
  return value === null || value === undefined ? "–" : formatCount(value);
};
const readOn = (metric: DomainMetric | null) =>
  metric ? shortDay(metric.day) : "–";

const columns = computed(() => [
  { key: "domain", label: t("domainMetrics.compare.domain") },
  ...FIGURES.map((key) => ({
    key,
    label: t(`domainMetrics.figure.${key}`),
    align: "right" as const,
  })),
  {
    key: "day",
    label: t("domainMetrics.compare.asOf"),
    align: "right" as const,
  },
]);
/* Numbers sort as numbers; a figure nobody has sorts below every number. */
const rows = computed(() =>
  domains.value.map((entry) => ({
    domain: entry.domain,
    own: entry.own ? 1 : 0,
    day: entry.metric?.day ?? "",
    ...Object.fromEntries(
      FIGURES.map((key) => [key, entry.metric?.[key] ?? -1]),
    ),
  })),
);
const metricOf = (domain: unknown) =>
  domains.value.find((entry) => entry.domain === domain)?.metric ?? null;

const fetching = usePaidAction({
  projectId: props.projectId,
  estimate: () =>
    $fetch<PaidEstimate>(`${base}/comparison/estimate`, { method: "POST" }),
  run: (_input, consent) =>
    $fetch<DomainComparison>(`${base}/comparison`, {
      method: "POST",
      body: consent,
    }),
  onDone: (result) => {
    comparison.data.value = result;
  },
});

/* ── Watch ───────────────────────────────────────────────────────────── */

const status = computed(() => watched.data.value ?? null);
/** The interval chosen but not yet confirmed. */
const pending = ref<DomainWatchInterval | null>(null);
const switching = ref(false);
const switchFailed = ref(false);

const watching = usePaidAction({
  projectId: props.projectId,
  scheduleOnly: true,
  estimate: () =>
    $fetch<DomainWatchEstimate>(`${base}/watch/estimate`, {
      method: "POST",
      body: { interval: pending.value },
    }),
  run: (_input, consent) =>
    $fetch<DomainWatchStatus>(`${base}/watch`, {
      method: "PUT",
      body: { interval: pending.value, ...consent },
    }),
  onDone: (result) => {
    watched.data.value = result;
    pending.value = null;
  },
});
watch(
  () => watching.phase,
  (phase) => {
    if (phase === "closed") pending.value = null;
  },
);

/** Lowering costs nothing and is saved at once; raising is confirmed. */
async function choose(value: string) {
  const next = DOMAIN_WATCH_INTERVALS.find((interval) => interval === value);
  const current = status.value?.interval;
  if (!next || !current || switching.value) return;
  if (watching.phase === "running") return;
  watching.cancel();
  switchFailed.value = false;
  if (next === current) return;
  if (DOMAIN_WATCH_RUNS[next] > DOMAIN_WATCH_RUNS[current]) {
    pending.value = next;
    await watching.open();
    return;
  }
  switching.value = true;
  try {
    watched.data.value = await $fetch<DomainWatchStatus>(`${base}/watch`, {
      method: "PUT",
      body: { interval: next },
    });
  } catch {
    switchFailed.value = true;
  } finally {
    switching.value = false;
  }
}

const intervals = computed(() =>
  DOMAIN_WATCH_INTERVALS.map((value) => ({
    value,
    label: t(`domainMetrics.watch.interval.${value}`),
  })),
);
const chosen = computed(() => pending.value ?? status.value?.interval ?? "off");

/* What the running watch costs a month; hidden amounts show nothing. */
const monthly = useAsyncData(
  computed(
    () =>
      `domain-watch-price:${props.projectId}:${status.value?.interval ?? "off"}`,
  ),
  async (): Promise<{ price: string | null }> => {
    const interval = status.value?.interval;
    /* The price is asked on a paid route, which a viewer may not call. */
    if (!interval || interval === "off" || !can("project.spend")) {
      return { price: null };
    }
    const quote = await $fetch<DomainWatchEstimate>(`${base}/watch/estimate`, {
      method: "POST",
      body: { interval },
    });
    return {
      price:
        quote.maxUsd === null
          ? null
          : formatUsd(quote.expectedUsd, locale.value),
    };
  },
  { server: false, lazy: true },
);
const price = computed(() => monthly.data.value?.price ?? null);

/* "Für 0,43 $ im Monat einschalten"; without a visible amount the verb alone. */
const confirmText = computed(() => {
  const quote = watching.estimate;
  const price = formatUsdMax(quote?.maxUsd, locale.value);
  if (price === null) return undefined;
  const upTo = price !== formatUsdMax(quote!.expectedUsd, locale.value);
  return t(`domainMetrics.watch.${upTo ? "confirmUpTo" : "confirm"}`, {
    price,
  });
});

/* ── Charts and warnings ─────────────────────────────────────────────── */

const readings = computed(() => [...(status.value?.history ?? [])].reverse());
const chartOf = (key: "estimatedTraffic" | "rank") => [
  {
    key,
    name: t(`domainMetrics.figure.${key}`),
    color: "blue" as const,
    points: readings.value.map((entry) => ({
      date: entry.day,
      value: entry[key],
    })),
  },
];
const charts = computed(() =>
  (["estimatedTraffic", "rank"] as const).filter((key) =>
    readings.value.some((entry) => entry[key] !== null),
  ),
);

function alertText(alert: DomainAlert) {
  switch (alert.kind) {
    case "traffic_drop":
    case "rank_drop":
      return t(`domainMetrics.alert.${alert.kind}`, {
        from: formatCount(alert.from),
        to: formatCount(alert.to),
      });
    default:
      return t(`domainMetrics.alert.${alert.kind}`, {
        count: alert.links.length,
      });
  }
}
const bare = (url: string) => url.replace(/^https?:\/\//, "");
const warnings = computed(() =>
  (status.value?.history ?? []).flatMap((entry) =>
    entry.alerts.map((alert) => ({
      key: `${entry.day}:${alert.kind}`,
      day: shortDay(entry.day),
      text: alertText(alert),
      links: "links" in alert ? alert.links.map((l) => l.sourceUrl) : [],
    })),
  ),
);
</script>

<template>
  <div class="grid gap-4">
    <AppDetailState v-if="comparisonState === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="comparisonState === 'failed'"
      kind="error"
      :message="$t('domainMetrics.loadError')"
      @retry="comparison.refresh()"
    />
    <RhCard v-else :title="$t('domainMetrics.compare.title')">
      <template #actions>
        <AppCapabilityGate
          capability="project.spend"
          :label="$t('domainMetrics.compare.fetch')"
        >
          <RhButton
            variant="secondary"
            :disabled="!!fetching.blocked"
            @click="fetching.open()"
          >
            {{ $t("domainMetrics.compare.fetch") }}
          </RhButton>
        </AppCapabilityGate>
      </template>
      <AppPaidActionConfirm
        class="mt-3"
        :action="fetching"
        :title="$t('domainMetrics.compare.confirmTitle', domains.length)"
        :verb="$t('domainMetrics.compare.verb')"
        block-note
      />

      <RhListTable
        class="-mx-[22px] mt-3 -mb-5 !rounded-t-none !shadow-none max-md:hidden"
        :columns="columns"
        :rows="rows"
        state="ready"
        :page-size="0"
        :labels="labels"
        :empty-text="$t('domainMetrics.compare.title')"
      >
        <template #cell-domain="{ row }">
          <span class="break-all">{{ row.domain }}</span>
          <RhChip v-if="row.own" tone="blue" class="ml-2">
            {{ $t("domainMetrics.compare.own") }}
          </RhChip>
        </template>
        <template v-for="key in FIGURES" :key="key" #[`cell-${key}`]="{ row }">
          {{ figure(metricOf(row.domain), key) }}
        </template>
        <template #cell-day="{ row }">
          <span class="text-fg-2">{{ readOn(metricOf(row.domain)) }}</span>
        </template>
      </RhListTable>

      <ul class="mt-3 md:hidden">
        <li
          v-for="entry in domains"
          :key="entry.domain"
          class="border-t border-line-soft py-3"
        >
          <div class="flex flex-wrap items-center gap-2">
            <b class="text-sm font-medium break-all text-fg">
              {{ entry.domain }}
            </b>
            <RhChip v-if="entry.own" tone="blue">
              {{ $t("domainMetrics.compare.own") }}
            </RhChip>
          </div>
          <dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
            <div v-for="key in FIGURES" :key="key">
              <dt class="text-xs text-fg-3">
                {{ $t(`domainMetrics.figure.${key}`) }}
              </dt>
              <dd class="text-sm text-fg">{{ figure(entry.metric, key) }}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-3">
                {{ $t("domainMetrics.compare.asOf") }}
              </dt>
              <dd class="text-sm text-fg">{{ readOn(entry.metric) }}</dd>
            </div>
          </dl>
        </li>
      </ul>
    </RhCard>

    <AppDetailState
      v-if="watched.status.value === 'error'"
      kind="error"
      :message="$t('domainMetrics.loadError')"
      @retry="watched.refresh()"
    />
    <RhCard v-else-if="status" :title="$t('domainMetrics.watch.title')">
      <template #actions>
        <span v-if="price" class="text-sm text-fg-2">
          {{ $t("domainMetrics.watch.perMonth", { price }) }}
        </span>
        <AppCapabilityGate capability="project.spend">
          <RhSegmented
            :model-value="chosen"
            :options="intervals"
            :label="$t('domainMetrics.watch.title')"
            @update:model-value="choose"
          />
          <template #locked>
            <span class="text-sm text-fg">
              {{ $t(`domainMetrics.watch.interval.${status.interval}`) }}
            </span>
          </template>
        </AppCapabilityGate>
      </template>

      <AppPaidActionConfirm
        class="mt-3"
        :action="watching"
        :title="
          $t(`domainMetrics.watch.interval.${pending ?? status.interval}`)
        "
        :verb="$t('domainMetrics.watch.verb')"
        :confirm-text="confirmText"
      />
      <p v-if="switchFailed" class="mt-3 text-sm text-red" role="alert">
        {{ $t("domainMetrics.saveError") }}
      </p>

      <div v-if="charts.length" class="mt-4 grid gap-6 lg:grid-cols-2">
        <div v-for="key in charts" :key="key" class="min-w-0">
          <p class="mb-2 text-[13px] text-fg-2">
            {{ $t(`domainMetrics.figure.${key}`) }}
          </p>
          <RhLineChart
            :start-date="readings[0]!.day"
            :end-date="readings.at(-1)!.day"
            :series="chartOf(key)"
            :summary="$t(`domainMetrics.figure.${key}`)"
            :locale="locale"
            :height="200"
            axis="count"
          />
        </div>
      </div>
      <p v-else-if="status.interval !== 'off'" class="mt-3 text-sm text-fg-2">
        {{ $t("domainMetrics.watch.noReading") }}
      </p>

      <template v-if="warnings.length">
        <h4 class="mt-6 text-sm font-medium text-fg">
          {{ $t("domainMetrics.watch.warnings") }}
        </h4>
        <ul class="mt-1">
          <li
            v-for="warning in warnings"
            :key="warning.key"
            class="flex gap-4 border-b border-line-soft py-2.5 text-sm last:border-b-0"
          >
            <span class="w-14 shrink-0 text-fg-2">{{ warning.day }}</span>
            <div class="min-w-0">
              <p>{{ warning.text }}</p>
              <ul v-if="warning.links.length" class="mt-1">
                <li
                  v-for="link in warning.links"
                  :key="link"
                  class="font-mono text-[12.5px] break-all text-fg-2"
                >
                  {{ bare(link) }}
                </li>
              </ul>
            </div>
          </li>
        </ul>
      </template>
    </RhCard>
  </div>
</template>
