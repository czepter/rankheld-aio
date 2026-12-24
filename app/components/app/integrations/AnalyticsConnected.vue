<script setup lang="ts">
import type {
  AnalyticsEventsPage,
  AnalyticsProperty,
  AnalyticsStatus,
  UnmatchedPage,
} from "~/utils/analytics-types";
import {
  analyticsErrorText,
  apiError,
  backfillProgress,
  daysBetween,
  formatCount,
  formatDate,
  formatDayMonth,
  formatRate,
  formatWhen,
} from "~/utils/analytics-ui";
import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

/** A connected source: its connection, the fetches and what matched no page. */
const props = defineProps<{ projectId: string; status: AnalyticsStatus }>();
/* `refresh` reads the status again, `setup` opens the form for another one. */
const emit = defineEmits<{
  refresh: [];
  setup: [provider: AnalyticsProperty, mode: "source" | "site"];
}>();

const { t, locale } = useI18n();
const base = `/api/projects/${encodeURIComponent(props.projectId)}`;

const property = computed(() => props.status.property!);
const provider = computed(() => props.status.provider!);
/* Off: the data and disconnecting stay, everything that connects goes. */
const canConnect = computed(() => props.status.access.canConnect);
const source = computed(() => props.status.providerName ?? "");
const google = computed(() => provider.value === "google");
const usesKey = computed(() => provider.value !== "matomo");
const reauth = computed(
  () => props.status.status === "reauth" || !!property.value.reauthRequiredAt,
);
const running = computed(
  () =>
    !reauth.value &&
    ["queued", "running"].includes(property.value.backfillStatus),
);
const failed = computed(
  () =>
    !reauth.value &&
    !running.value &&
    (property.value.backfillStatus === "failed" ||
      property.value.lastSyncStatus === "failed"),
);
const notes = computed(() => property.value.lastSyncNotes);
const summarised = computed(
  () =>
    !!notes.value &&
    (notes.value.thresholded || notes.value.otherRow || notes.value.sampled),
);
const days = computed(() =>
  property.value.dataFrom && property.value.dataTo
    ? daysBetween(property.value.dataFrom, property.value.dataTo)
    : 0,
);
const progress = computed(() =>
  backfillProgress(property.value.dataTo, property.value.backfillMonths),
);
const lastSync = computed(() =>
  property.value.lastSyncAt
    ? formatWhen(t, property.value.lastSyncAt, locale.value)
    : t("analyticsUi.connected.never"),
);

const facts = computed(() => {
  const current = property.value;
  const fact = (key: string, label: string, value: string) => ({
    key,
    label,
    value,
  });
  const zone = fact(
    "zone",
    t("analyticsUi.connected.zoneCurrency"),
    [current.timeZone, current.currency].filter(Boolean).join(" · ") || "—",
  );
  const last = fact(
    "lastSync",
    t("analyticsUi.connected.lastSync"),
    lastSync.value,
  );
  if (google.value) {
    return [
      last,
      fact(
        "stored",
        t("analyticsUi.connected.stored"),
        current.dataFrom
          ? t("analyticsUi.connected.storedValue", {
              days: days.value,
              date: formatDate(current.dataFrom, locale.value),
            })
          : "—",
      ),
      fact(
        "account",
        t("analyticsUi.connected.googleAccount"),
        current.googleAccountEmail ?? "—",
      ),
      zone,
    ];
  }
  return [
    fact("source", t("analyticsUi.connected.source"), source.value),
    ...(current.baseUrl
      ? [
          fact(
            "address",
            t("analyticsUi.setup.address"),
            current.baseUrl.replace(/^https:\/\//, ""),
          ),
        ]
      : []),
    fact("website", t("analyticsUi.setup.website"), current.siteName),
    fact(
      "secret",
      t(usesKey.value ? "analyticsUi.setup.apiKey" : "analyticsUi.setup.token"),
      current.tokenStoredAt
        ? t("analyticsUi.connected.storedSecret", {
            date: formatDayMonth(current.tokenStoredAt, locale.value),
          })
        : "—",
    ),
    zone,
    fact(
      "counted",
      t("analyticsUi.connected.counted"),
      t(`analyticsUi.connected.countedValue.${provider.value}`),
    ),
    ...(provider.value === "plausible"
      ? [
          fact(
            "hosting",
            t("analyticsUi.setup.hosting"),
            t(
              current.baseUrl
                ? "analyticsUi.setup.own"
                : "analyticsUi.setup.cloud",
            ),
          ),
        ]
      : []),
    last,
  ];
});

/* ── Disconnecting and changing ────────────────────────────────────────── */

const dialog = ref<"disconnect" | "source" | "site" | null>(null);
function disconnected() {
  const mode = dialog.value;
  if (mode === "source" || mode === "site") {
    emit("setup", property.value, mode);
  } else {
    emit("refresh");
  }
}

/* ── Token and fetching again ──────────────────────────────────────────── */

const tokenOpen = ref(false);
const token = ref("");
const pending = ref(false);
const actionError = ref("");
const tokenShown = computed(
  () => canConnect.value && !google.value && (tokenOpen.value || reauth.value),
);

async function act(run: () => Promise<unknown>) {
  pending.value = true;
  actionError.value = "";
  try {
    await run();
    tokenOpen.value = false;
    token.value = "";
    emit("refresh");
  } catch (error) {
    /* Without the right to connect, no words that ask for another token or
       website. */
    actionError.value =
      !canConnect.value && apiError(error).code === "analytics_reauth_required"
        ? t("analyticsUi.connected.expired")
        : analyticsErrorText(t, locale.value, error, {
            source: source.value,
            provider: provider.value,
            site: canConnect.value ? property.value.siteName : undefined,
          });
  } finally {
    pending.value = false;
  }
}

const saveToken = () =>
  act(() =>
    $fetch(
      `/api/analytics/token-connections/${property.value.connectionId}/token`,
      { method: "POST", body: { token: token.value.trim() } },
    ),
  );

const fetchAgain = () =>
  act(() =>
    $fetch(`${base}/analytics-connect`, {
      method: "POST",
      body: {
        provider: provider.value,
        connectionId: property.value.connectionId,
        siteId: property.value.siteId,
        reconnect: true,
        ...(provider.value === "umami"
          ? { timeZone: property.value.timeZone }
          : {}),
      },
    }),
  );

const oauthHref = computed(() =>
  withOAuthLocale(
    `/api/analytics/oauth-start?projectCuid=${encodeURIComponent(props.projectId)}`,
    locale.value,
  ),
);

/* A running backfill is read again until it ends. It plans the next read
   itself: a failed one brings no new status to react to. */
let poll: ReturnType<typeof setTimeout> | null = null;
const stopPolling = () => {
  if (poll) clearTimeout(poll);
  poll = null;
};
function schedulePoll() {
  stopPolling();
  if (!running.value) return;
  poll = setTimeout(() => {
    emit("refresh");
    schedulePoll();
  }, 15_000);
}
onMounted(() => {
  watch(() => props.status, schedulePoll, { immediate: true });
});
onBeforeUnmount(stopPolling);

/* ── Fetches ───────────────────────────────────────────────────────────── */

const events = ref<AnalyticsEventsPage["items"]>([]);
const eventTotal = ref(0);
const eventCursor = ref<number | null>(null);
const eventsFailed = ref(false);

async function loadEvents(older = false) {
  eventsFailed.value = false;
  try {
    const page = await $fetch<AnalyticsEventsPage>(`${base}/analytics/events`, {
      query: older ? { cursor: eventCursor.value, limit: 20 } : { limit: 5 },
    });
    events.value = older ? [...events.value, ...page.items] : page.items;
    eventTotal.value = page.total;
    eventCursor.value = page.nextCursor;
  } catch {
    eventsFailed.value = true;
  }
}

const eventRows = computed(() =>
  events.value.map((event) => {
    const backfill = event.type === "ga-backfill-complete";
    return {
      id: event.id,
      time: formatWhen(t, event.createdAt, locale.value),
      title: t(
        backfill ? "analyticsUi.events.backfill" : "analyticsUi.events.daily",
      ),
      detail: t(
        backfill
          ? "analyticsUi.events.backfillDetail"
          : "analyticsUi.events.dailyDetail",
        { days: event.dailyRows },
      ),
    };
  }),
);

/* ── Landing pages without a page ──────────────────────────────────────── */

const SHOWN = 4;
const unmatched = ref<UnmatchedPage | null>(null);
const unmatchedFailed = ref(false);
const showAll = ref(false);

async function loadUnmatched(page = 1) {
  const from = property.value.dataFrom;
  if (!from || property.value.unmatchedLandingPages === 0) return;
  unmatchedFailed.value = false;
  try {
    unmatched.value = await $fetch<UnmatchedPage>(
      `${base}/analytics/unmatched`,
      {
        query: {
          startDate: from,
          endDate: new Date().toISOString().slice(0, 10),
          page,
        },
      },
    );
  } catch {
    unmatchedFailed.value = true;
  }
}

const unmatchedRows = computed(() => {
  const data = unmatched.value;
  if (!data) return [];
  return (showAll.value ? data.rows : data.rows.slice(0, SHOWN)).map((row) => ({
    key: `${row.host}${row.landingPath}`,
    path: row.landingPath,
    sessions: formatCount(row.sessions, locale.value),
    share: formatRate(
      data.totalSessions > 0 ? row.sessions / data.totalSessions : null,
      locale.value,
    ),
  }));
});

onMounted(() => {
  void loadEvents();
  void loadUnmatched();
});
</script>

<template>
  <div class="space-y-6" data-analytics-connected>
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
          {{ t("analyticsUi.title") }}
        </h2>
        <p class="mt-1.5 text-sm text-fg-2 [overflow-wrap:anywhere]">
          {{ source }}, {{ property.siteName
          }}<template v-if="google"> · {{ property.siteId }}</template>
        </p>
      </div>
      <AppCapabilityGate
        capability="google.connect"
        :label="
          canConnect
            ? t('analyticsUi.connected.changeSource')
            : t('analyticsUi.connected.disconnect')
        "
      >
        <div class="flex flex-wrap items-center gap-2">
          <Button
            v-if="canConnect && !google && !reauth"
            variant="outline"
            size="sm"
            @click="tokenOpen = !tokenOpen"
          >
            {{
              usesKey
                ? t("analyticsUi.connected.replaceKey")
                : t("analyticsUi.connected.replaceToken")
            }}
          </Button>
          <Button
            v-if="canConnect"
            variant="outline"
            size="sm"
            @click="dialog = 'site'"
          >
            {{
              google
                ? t("analyticsUi.connected.changeProperty")
                : t("analyticsUi.connected.changeWebsite")
            }}
          </Button>
          <Button
            v-if="canConnect"
            variant="ghost"
            size="sm"
            @click="dialog = 'source'"
          >
            {{ t("analyticsUi.connected.changeSource") }}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="bg-red-bg text-red hover:bg-red-bg hover:text-red"
            @click="dialog = 'disconnect'"
          >
            {{ t("analyticsUi.connected.disconnect") }}
          </Button>
        </div>
      </AppCapabilityGate>
    </div>

    <p v-if="actionError" class="text-sm text-destructive" role="alert">
      {{ actionError }}
    </p>

    <div v-if="reauth" class="rounded-xl bg-amber-bg px-4 py-3" data-reauth>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-sm text-amber">
          {{
            google
              ? t("analyticsUi.connected.googleEnded")
              : t(
                  usesKey
                    ? "analyticsUi.connected.keyRefused"
                    : "analyticsUi.connected.tokenRefused",
                  { source },
                )
          }}
        </p>
        <RhChip v-if="property.dataTo" tone="warn">
          {{
            t("analyticsUi.connected.asOf", {
              date: formatDayMonth(property.dataTo, locale),
            })
          }}
        </RhChip>
        <AppCapabilityGate
          v-if="google && canConnect"
          capability="google.connect"
          :label="t('analyticsUi.connected.reconnect')"
        >
          <Button as="a" size="sm" :href="oauthHref">
            {{ t("analyticsUi.connected.reconnect") }}
          </Button>
        </AppCapabilityGate>
      </div>
      <p v-if="!google && canConnect" class="mt-1 text-sm text-fg-2">
        {{
          t(
            usesKey
              ? "analyticsUi.connected.createKey"
              : "analyticsUi.connected.createToken",
            { source },
          )
        }}
      </p>
    </div>

    <AppCapabilityGate v-if="tokenShown" capability="google.connect">
      <form
        class="flex max-w-[560px] flex-wrap items-end gap-2"
        @submit.prevent="saveToken"
      >
        <label class="grid min-w-[240px] flex-1 gap-1.5 text-sm text-fg">
          {{
            usesKey
              ? t("analyticsUi.connected.newKey")
              : t("analyticsUi.connected.newToken")
          }}
          <Input v-model="token" type="password" autocomplete="off" required />
        </label>
        <Button type="submit" :loading="pending">
          {{
            usesKey
              ? t("analyticsUi.connected.saveKey")
              : t("analyticsUi.connected.saveToken")
          }}
        </Button>
      </form>
    </AppCapabilityGate>

    <RhCard v-if="running" data-backfill>
      <RhChip tone="blue">{{ t("analyticsUi.connected.running") }}</RhChip>
      <div class="mt-3 flex items-baseline justify-between gap-4 text-sm">
        <p class="text-fg">
          {{
            t("analyticsUi.connected.progress", {
              loaded: progress.loaded,
              total: progress.total,
            })
          }}
        </p>
        <p class="text-fg-2 tabular-nums">{{ progress.percent }} %</p>
      </div>
      <div
        class="mt-2 h-1.5 overflow-hidden rounded-full bg-raised"
        role="progressbar"
        :aria-valuenow="progress.percent"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div
          class="h-full bg-blue"
          :style="{ width: `${progress.percent}%` }"
        />
      </div>
      <RhFacts
        :items="[
          {
            key: 'until',
            label: t('analyticsUi.connected.loadedUntil'),
            value: property.dataTo ? formatDate(property.dataTo, locale) : '—',
          },
          {
            key: 'last',
            label: t('analyticsUi.connected.lastSync'),
            value: lastSync,
          },
        ]"
      />
      <p class="mt-2 text-sm text-fg-2">
        {{ t("analyticsUi.connected.comparisonLater") }}
      </p>
    </RhCard>

    <div
      v-if="failed"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
    >
      <p class="text-sm text-amber">
        {{ t("analyticsUi.connected.syncFailed") }}
      </p>
      <AppCapabilityGate
        capability="google.connect"
        :label="t('analyticsUi.connected.fetchAgain')"
      >
        <Button
          size="sm"
          variant="outline"
          :loading="pending"
          @click="fetchAgain"
        >
          {{ t("analyticsUi.connected.fetchAgain") }}
        </Button>
      </AppCapabilityGate>
    </div>

    <div
      v-if="notes?.segmentEmpty"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
    >
      <p class="text-sm text-amber">
        {{ t("analyticsUi.connected.segmentEmpty", { source }) }}
        <template v-if="provider === 'matomo'">
          {{ t("analyticsUi.connected.segmentEmptyMatomo") }}
        </template>
      </p>
      <AppCapabilityGate
        capability="google.connect"
        :label="t('analyticsUi.connected.fetchAgain')"
      >
        <Button
          size="sm"
          variant="outline"
          :loading="pending"
          @click="fetchAgain"
        >
          {{ t("analyticsUi.connected.fetchAgain") }}
        </Button>
      </AppCapabilityGate>
    </div>

    <RhCard
      :title="google ? undefined : t('analyticsUi.connected.connectionList')"
    >
      <RhFacts :items="facts" />
    </RhCard>

    <section>
      <h3 class="mb-2 text-[17px] font-medium text-fg">
        {{ t("analyticsUi.events.title") }}
      </h3>
      <div class="overflow-x-auto rounded-xl bg-card shadow-card">
        <table class="rh-table w-full">
          <thead>
            <tr>
              <th>{{ t("analyticsUi.events.time") }}</th>
              <th>{{ t("analyticsUi.events.event") }}</th>
              <th class="text-right">{{ t("analyticsUi.events.detail") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in eventRows" :key="row.id">
              <td class="whitespace-nowrap">{{ row.time }}</td>
              <td>{{ row.title }}</td>
              <td class="text-right">{{ row.detail }}</td>
            </tr>
            <tr v-if="eventRows.length === 0">
              <td colspan="3" class="text-fg-2">
                {{
                  eventsFailed
                    ? t("analyticsUi.common.loadFailed")
                    : t("analyticsUi.events.none")
                }}
              </td>
            </tr>
          </tbody>
        </table>
        <div
          v-if="eventRows.length > 0"
          class="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-3.5 py-2.5 text-[13px] text-fg-2"
        >
          <p>
            {{
              t("analyticsUi.events.count", {
                shown: eventRows.length,
                total: eventTotal,
              })
            }}
          </p>
          <Button
            v-if="eventCursor"
            variant="outline"
            size="sm"
            @click="loadEvents(true)"
          >
            {{ t("analyticsUi.events.older") }}
          </Button>
        </div>
      </div>
    </section>

    <p
      v-if="summarised"
      class="rounded-xl bg-amber-bg px-4 py-3 text-sm text-amber"
    >
      {{
        t("analyticsUi.connected.summarised", {
          source: google ? "Analytics" : source,
        })
      }}
    </p>

    <section v-if="property.unmatchedLandingPages > 0" data-unmatched>
      <div class="mb-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h3 class="text-[17px] font-medium text-fg">
          {{ t("analyticsUi.unmatched.title") }}
        </h3>
        <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">
          {{
            t(
              google
                ? "analyticsUi.unmatched.summary"
                : "analyticsUi.unmatched.summaryVisits",
              {
                count: property.unmatchedLandingPages,
                share: formatRate(property.unmatchedShare, locale),
              },
            )
          }}
        </span>
        <button
          v-if="property.unmatchedLandingPages > SHOWN"
          type="button"
          class="rh-link cursor-pointer text-[14.5px]"
          @click="showAll = !showAll"
        >
          {{
            showAll
              ? t("analyticsUi.unmatched.less")
              : t("analyticsUi.unmatched.all")
          }}
        </button>
      </div>
      <div class="overflow-x-auto rounded-xl bg-card shadow-card">
        <p v-if="unmatchedFailed" class="px-3.5 py-3 text-sm text-fg-2">
          {{ t("analyticsUi.common.loadFailed") }}
        </p>
        <table v-else class="rh-table w-full">
          <thead>
            <tr>
              <th>{{ t("analyticsUi.unmatched.page") }}</th>
              <th class="text-right">
                {{
                  google
                    ? t("analyticsUi.metrics.sessions")
                    : t("analyticsUi.metrics.visits")
                }}
              </th>
              <th class="text-right">{{ t("analyticsUi.unmatched.share") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in unmatchedRows" :key="row.key">
              <td class="font-mono text-[13px] [overflow-wrap:anywhere]">
                {{ row.path }}
              </td>
              <td class="text-right tabular-nums">{{ row.sessions }}</td>
              <td class="text-right tabular-nums">{{ row.share }} %</td>
            </tr>
          </tbody>
        </table>
        <RhPager
          v-if="showAll && unmatched && unmatched.total > unmatched.pageSize"
          :range-text="
            t('analyticsUi.unmatched.range', {
              from: (unmatched.page - 1) * unmatched.pageSize + 1,
              to:
                (unmatched.page - 1) * unmatched.pageSize +
                unmatched.rows.length,
              total: unmatched.total,
            })
          "
          :page="unmatched.page"
          :pages="Math.ceil(unmatched.total / unmatched.pageSize)"
          :label="t('analyticsUi.unmatched.pager')"
          :previous-label="t('analyticsUi.unmatched.previous')"
          :next-label="t('analyticsUi.unmatched.next')"
          @update:page="loadUnmatched"
        />
      </div>
    </section>

    <AppIntegrationsAnalyticsDisconnectDialog
      :open="dialog !== null"
      :project-id="projectId"
      :mode="dialog ?? 'disconnect'"
      :source="source"
      :google="google"
      :can-connect="canConnect"
      :days="days"
      @update:open="(open: boolean) => open || (dialog = null)"
      @done="disconnected"
    />
  </div>
</template>
