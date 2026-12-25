<script setup lang="ts">
import type { AnalyticsSummary } from "~/utils/analytics-types";
import {
  analyticsKpis,
  formatCount,
  formatDayMonth,
  formatMoney,
  formatRate,
  formatWhen,
  sessionPoints,
  trafficWords,
} from "~/utils/analytics-ui";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.dashboard.analytics",
});

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const projectId = route.params.project as string;
const base = `/api/projects/${encodeURIComponent(projectId)}/analytics`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const settingsPath = localePath(`/project/${projectId}/settings/analytics`);

const days = ref("28");
const { data, error, pending, refresh } = await useAsyncData(
  `analytics-report:${projectId}`,
  () =>
    $fetch<AnalyticsSummary>(`${base}/summary`, {
      headers,
      query: { days: Number(days.value) },
    }),
  { watch: [days] },
);

/* Nothing to do and nothing to read: the page does not exist for this user. */
const hidden = computed(() => data.value?.access.visible === false);
const canConnect = computed(() => data.value?.access.canConnect ?? false);
if (hidden.value) {
  await navigateTo(localePath(`/project/${projectId}`), { replace: true });
}

const summary = computed(() => (data.value?.provider ? data.value : null));
const filled = computed(() => (summary.value?.hasData ? summary.value : null));
const google = computed(() => summary.value?.provider === "google");
const words = computed(() => trafficWords(summary.value?.provider ?? "google"));

const subtitle = computed(() => {
  if (!summary.value) return undefined;
  const text = t("analyticsUi.report.subtitle", {
    source: summary.value.providerName,
  });
  return filled.value
    ? `${text} · ${t("analyticsUi.connected.asOf", {
        date: formatDayMonth(filled.value.dataThrough, locale.value),
      })}`
    : text;
});

const kpis = computed(() => {
  const value = filled.value;
  if (!value) return [];
  return analyticsKpis(
    t,
    { ...value, comparable: value.dataFrom <= value.previousRange.startDate },
    /* Google has its own revenue report; the others show it here. */
    { revenue: !google.value, locale: locale.value },
  );
});

const chart = computed(() => {
  const value = filled.value;
  if (!value) return null;
  const name = t(words.value.sessions);
  return {
    startDate: value.range.startDate,
    endDate: value.range.endDate,
    title: t(words.value.perDay),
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

/* ── Landing pages and the other reports ───────────────────────────────── */

const TOP = 5;
const PAGE = 100;

type LandingRow = {
  host: string;
  landingPath: string;
  sessions: number;
  activeUsers: number;
  engagementRate: number | null;
  keyEvents: number | null;
};
type Report<Row> = { rows: Row[]; total: number };

const report = (key: string, limit: number, offset = 0) =>
  $fetch<Report<Record<string, unknown>>>(`${base}/reports/${key}`, {
    method: "POST",
    body: {
      startDate: filled.value!.range.startDate,
      endDate: filled.value!.range.endDate,
      limit,
      offset,
    },
  });

const all = ref(false);
const page = ref(1);
const landing = ref<Report<LandingRow> | null>(null);
const landingFailed = ref(false);
/* Only the newest request may fill the table. */
let landingTicket = 0;

async function loadLanding() {
  if (!filled.value) return;
  const ticket = ++landingTicket;
  landingFailed.value = false;
  try {
    const answer = await report(
      "landing_pages",
      all.value ? PAGE : TOP,
      all.value ? (page.value - 1) * PAGE : 0,
    );
    if (ticket === landingTicket) {
      landing.value = answer as unknown as Report<LandingRow>;
    }
  } catch {
    if (ticket === landingTicket) landingFailed.value = true;
  }
}

const picked = ref<string | null>(null);
const pickedReport = ref<Report<Record<string, unknown>> | null>(null);
const pickedError = ref<unknown>(null);
const pickedPending = ref(false);

async function pick(key: string | null) {
  picked.value = key;
  pickedReport.value = null;
  pickedError.value = null;
  if (!key) return;
  pickedPending.value = true;
  try {
    const answer = await report(key, PAGE);
    if (picked.value === key) pickedReport.value = answer;
  } catch (failure) {
    if (picked.value === key) pickedError.value = failure;
  } finally {
    if (picked.value === key) pickedPending.value = false;
  }
}

/* The two rows of the rail that say how much there is to see. */
const eventCount = ref<number | null>(null);
const healthCount = ref<number | null>(null);
/* Only the newest request may fill the two counts. */
let railTicket = 0;

async function loadRailCounts() {
  const ticket = ++railTicket;
  eventCount.value = null;
  healthCount.value = null;
  if (!google.value || !filled.value) return;
  const [events, health] = await Promise.allSettled([
    report("key_events", 1),
    report("measurement_health", 1),
  ]);
  if (ticket !== railTicket) return;
  if (events.status === "fulfilled") eventCount.value = events.value.total;
  const row = health.status === "fulfilled" ? health.value.rows[0] : undefined;
  if (row) {
    healthCount.value = [
      !row.receivesData,
      !row.keyEventsConfigured,
      Number(row.notSetLandingShare) >= 0.05,
    ].filter(Boolean).length;
  }
}

function loadAll() {
  page.value = 1;
  void loadLanding();
  void loadRailCounts();
  if (picked.value) void pick(picked.value);
}
onMounted(() => {
  loadAll();
  watch(() => filled.value?.range.startDate, loadAll);
});

function showAll(next: boolean) {
  all.value = next;
  page.value = 1;
  void loadLanding();
}
function goTo(next: number) {
  page.value = next;
  void loadLanding();
}

const columns = computed(() => {
  const capabilities = filled.value?.capabilities;
  const rows = landing.value?.rows ?? [];
  return {
    /* Google's table leads with engagement; the others count visitors. */
    visitors: !google.value,
    engagement: !!capabilities?.engagedSessions.landingPage,
    /* Some sources answer conversions per page only sometimes. */
    keyEvents:
      !!capabilities?.keyEvents.landingPage ||
      rows.some((row) => row.keyEvents !== null),
  };
});

const extras = computed(() => {
  const value = filled.value;
  if (!google.value || !value) return [];
  const item = (key: string, label: string, note: string) => ({
    key,
    label: t(`analyticsUi.extra.${label}`),
    note,
  });
  const events = eventCount.value;
  const notes = healthCount.value;
  return [
    item(
      "key_events",
      "keyEvents",
      events === null
        ? ""
        : t("analyticsUi.extra.eventCount", { count: events }, events),
    ),
    item("acquisition", "channels", t("analyticsUi.extra.allChannels")),
    ...(value.showRevenue
      ? [
          item(
            "ecommerce",
            "revenue",
            formatMoney(value.current.revenue, value.currency, locale.value),
          ),
        ]
      : []),
    item("site_search", "siteSearch", t("analyticsUi.extra.siteSearchHint")),
    item("audience", "audience", t("analyticsUi.extra.audienceHint")),
    item(
      "measurement_health",
      "health",
      notes === null
        ? ""
        : t("analyticsUi.extra.healthCount", { count: notes }, notes),
    ),
  ];
});
const pickedLabel = computed(
  () => extras.value.find((item) => item.key === picked.value)?.label,
);
</script>

<template>
  <div v-if="!hidden" class="px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader title="Analytics" :description="subtitle">
      <template v-if="summary" #actions>
        <RhSegmented
          v-model="days"
          :label="t('analyticsUi.report.range')"
          :options="[
            { value: '28', label: t('analyticsUi.report.days28') },
            { value: '91', label: t('analyticsUi.report.months3') },
            { value: '365', label: t('analyticsUi.report.months12') },
          ]"
        />
      </template>
    </RhPageHeader>

    <div class="mt-[30px] space-y-[18px]">
      <RhCard v-if="error">
        <p class="text-sm text-destructive" role="alert">
          {{ t("analyticsUi.common.loadFailed") }}
        </p>
        <Button variant="outline" size="sm" class="mt-3" @click="refresh()">
          {{ t("analyticsUi.common.retry") }}
        </Button>
      </RhCard>
      <p v-else-if="!data && pending" class="text-sm text-fg-2">
        {{ t("analyticsUi.common.loading") }}
      </p>
      <RhCard v-else-if="!summary">
        <p class="text-[15px] text-fg">
          {{ t("analyticsUi.card.notConnected") }}
        </p>
        <AppCapabilityGate
          v-if="canConnect"
          capability="google.connect"
          :label="t('analyticsUi.common.connect')"
          class="mt-3"
        >
          <Button as="a" size="sm" class="mt-3" :href="settingsPath">
            {{ t("analyticsUi.common.connect") }}
          </Button>
        </AppCapabilityGate>
      </RhCard>
      <template v-else>
        <div
          v-if="summary.status === 'reauth'"
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
        >
          <p class="text-sm text-amber">
            {{ t("analyticsUi.connected.expired") }}.
          </p>
          <AppCapabilityGate v-if="canConnect" capability="google.connect">
            <NuxtLink :to="settingsPath" class="rh-link text-sm">
              {{ t("analyticsUi.connected.reconnect") }}
            </NuxtLink>
          </AppCapabilityGate>
        </div>

        <RhCard v-if="!filled">
          <p class="text-sm text-fg-2">{{ t("analyticsUi.common.noData") }}</p>
        </RhCard>
        <template v-else>
          <RhKpiStrip :columns="kpis.length > 4 ? 5 : 4">
            <RhKpi
              v-for="kpi in kpis"
              :key="kpi.key"
              :label="kpi.label"
              :value="kpi.value"
              :unit="kpi.unit"
              :change="kpi.change"
              :tone="kpi.tone"
            />
          </RhKpiStrip>

          <div
            class="grid grid-cols-1 gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_280px]"
          >
            <div class="min-w-0 space-y-[26px]">
              <RhCard v-if="chart" :title="chart.title">
                <RhLineChart
                  class="mt-3"
                  :start-date="chart.startDate"
                  :end-date="chart.endDate"
                  :series="chart.series"
                  :summary="chart.title"
                  :height="170"
                  axis="count"
                  :format="(value: number) => formatCount(value, locale)"
                />
              </RhCard>

              <section v-if="picked">
                <div class="mb-2 flex flex-wrap items-baseline gap-x-2.5">
                  <h2 class="min-w-0 flex-1 text-[17px] font-medium text-fg">
                    {{ pickedLabel }}
                  </h2>
                  <button
                    type="button"
                    class="rh-link cursor-pointer text-[14.5px]"
                    @click="pick(null)"
                  >
                    {{ t("analyticsUi.report.landingPages") }}
                  </button>
                </div>
                <div class="overflow-hidden rounded-xl bg-card shadow-card">
                  <p v-if="pickedPending" class="px-3.5 py-3 text-sm text-fg-2">
                    {{ t("analyticsUi.common.loading") }}
                  </p>
                  <AppAnalyticsExtraReport
                    v-else
                    :report="picked"
                    :rows="pickedReport?.rows ?? []"
                    :currency="filled.currency"
                    :error="pickedError"
                    :can-connect="canConnect"
                  />
                </div>
              </section>

              <section v-else data-landing-pages>
                <div class="mb-2 flex flex-wrap items-baseline gap-x-2.5">
                  <h2 class="text-[17px] font-medium text-fg">
                    {{ t("analyticsUi.report.landingPages") }}
                  </h2>
                  <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">
                    {{ t(words.byTraffic) }}
                  </span>
                  <button
                    v-if="landing && landing.total > TOP"
                    type="button"
                    class="rh-link cursor-pointer text-[14.5px]"
                    @click="showAll(!all)"
                  >
                    {{
                      all
                        ? t("analyticsUi.report.topOnly")
                        : t("analyticsUi.report.seeAll", {
                            total: formatCount(landing.total, locale),
                          })
                    }}
                  </button>
                </div>
                <div class="overflow-hidden rounded-xl bg-card shadow-card">
                  <p v-if="landingFailed" class="px-3.5 py-3 text-sm text-fg-2">
                    {{ t("analyticsUi.common.loadFailed") }}
                  </p>
                  <p v-else-if="!landing" class="px-3.5 py-3 text-sm text-fg-2">
                    {{ t("analyticsUi.common.loading") }}
                  </p>
                  <p
                    v-else-if="landing.total === 0"
                    class="px-3.5 py-3 text-sm text-fg-2"
                  >
                    {{ t("analyticsUi.common.noData") }}
                  </p>
                  <div v-else class="overflow-x-auto">
                    <table class="rh-table w-full">
                      <thead>
                        <tr>
                          <th>{{ t("analyticsUi.unmatched.page") }}</th>
                          <th class="text-right">{{ t(words.sessions) }}</th>
                          <th v-if="columns.visitors" class="text-right">
                            {{ t(words.activeUsers) }}
                          </th>
                          <th v-if="columns.engagement" class="text-right">
                            {{ t(words.engagement) }}
                          </th>
                          <th v-if="columns.keyEvents" class="text-right">
                            {{ t(words.keyEvents) }}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="row in landing.rows"
                          :key="`${row.host}${row.landingPath}`"
                        >
                          <td
                            class="font-mono text-[13px] [overflow-wrap:anywhere]"
                          >
                            {{ row.landingPath }}
                          </td>
                          <td class="text-right tabular-nums">
                            {{ formatCount(row.sessions, locale) }}
                          </td>
                          <td
                            v-if="columns.visitors"
                            class="text-right tabular-nums"
                          >
                            {{ formatCount(row.activeUsers, locale) }}
                          </td>
                          <td
                            v-if="columns.engagement"
                            class="text-right tabular-nums"
                          >
                            {{ formatRate(row.engagementRate, locale) }} %
                          </td>
                          <td
                            v-if="columns.keyEvents"
                            class="text-right tabular-nums"
                          >
                            {{ formatCount(row.keyEvents, locale) }}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <RhPager
                    v-if="all && landing && landing.total > PAGE"
                    :range-text="
                      t('analyticsUi.unmatched.range', {
                        from: (page - 1) * PAGE + 1,
                        to: (page - 1) * PAGE + landing.rows.length,
                        total: formatCount(landing.total, locale),
                      })
                    "
                    :page="page"
                    :pages="Math.ceil(landing.total / PAGE)"
                    :label="t('analyticsUi.unmatched.pager')"
                    :previous-label="t('analyticsUi.unmatched.previous')"
                    :next-label="t('analyticsUi.unmatched.next')"
                    @update:page="goTo"
                  />
                </div>
              </section>
            </div>

            <aside class="min-w-0 space-y-8">
              <RhRowList
                v-if="extras.length > 0"
                :title="t('analyticsUi.report.more')"
              >
                <button
                  v-for="item in extras"
                  :key="item.key"
                  type="button"
                  class="flex w-full cursor-pointer items-center gap-4 py-3 text-left"
                  :aria-pressed="picked === item.key"
                  :data-report="item.key"
                  @click="pick(item.key)"
                >
                  <span class="min-w-0 flex-1">
                    <span class="block text-[15px] text-fg">
                      {{ item.label }}
                    </span>
                    <span class="block text-[13.5px] text-fg-2">
                      {{ item.note }}
                    </span>
                  </span>
                  <Icon
                    name="lucide:chevron-right"
                    class="size-4 text-fg-3"
                    aria-hidden="true"
                  />
                </button>
              </RhRowList>

              <section>
                <h2 class="text-[17px] font-medium text-fg">
                  {{ t("analyticsUi.report.connection") }}
                </h2>
                <RhFacts
                  :items="[
                    {
                      key: 'site',
                      label: t(
                        google
                          ? 'analyticsUi.report.property'
                          : 'analyticsUi.report.website',
                      ),
                      value: summary.siteName ?? '—',
                    },
                    {
                      key: 'sync',
                      label: t('analyticsUi.connected.lastSync'),
                      value: summary.lastSyncAt
                        ? formatWhen(t, summary.lastSyncAt, locale)
                        : t('analyticsUi.connected.never'),
                    },
                  ]"
                />
                <NuxtLink :to="settingsPath" class="rh-link text-sm">
                  {{ t("analyticsUi.report.settings") }}
                </NuxtLink>
              </section>
            </aside>
          </div>
        </template>
      </template>
    </div>
  </div>
</template>
