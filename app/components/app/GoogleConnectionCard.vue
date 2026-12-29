<script setup lang="ts">
import { localeTag } from "~~/shared/utils/locale-tag";
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { formatInt } from "~/utils/prototype-format";
import {
  canStartSync,
  formatSyncDate,
  shouldShowConnectAction,
  shouldShowDisconnectedPropertyState,
  shouldShowReconnectAction,
  storedDataRange,
  syncLevelChip,
  syncLevelName,
  type SyncLevelChip,
} from "~/utils/project-syncs-state";
import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

/* The Google half of the Search Performance settings: the property, its sync
   state and its data levels. The sync log below both sources is the page's. */
const props = defineProps<{ projectId: string }>();
const projectId = props.projectId;
const { t, locale } = useI18n();

/* The page awaits the same request first, so the answer is already here. */
const {
  data,
  pending,
  refresh,
  error: overviewError,
} = useProjectSyncOverview(projectId);

const oauthStartHref = computed(() =>
  withOAuthLocale(
    `/api/gsc/oauth-start?projectCuid=${encodeURIComponent(projectId)}&returnTo=settings-syncs`,
    locale.value,
  ),
);

const syncPending = ref(false);
const syncMessage = ref("");
const syncError = ref("");
const disconnectPending = ref(false);
const disconnectError = ref("");
const disconnectDialogOpen = ref(false);

const connectedProperty = computed(() => data.value.property);

const formatReauthDate = (iso: string) =>
  new Date(iso).toLocaleDateString(localeTag(locale.value), {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
const overviewFailed = computed(() => Boolean(overviewError.value));
const showConnectAction = computed(() =>
  shouldShowConnectAction(
    pending.value,
    connectedProperty.value,
    overviewFailed.value,
  ),
);
const showReconnectAction = computed(() =>
  shouldShowReconnectAction(pending.value, connectedProperty.value),
);
const canRunSync = computed(() =>
  canStartSync(pending.value, connectedProperty.value),
);
const showDisconnectedPropertyState = computed(() =>
  shouldShowDisconnectedPropertyState(
    pending.value,
    connectedProperty.value,
    overviewFailed.value,
  ),
);
const connectedAccount = computed(
  () =>
    data.value.property?.googleAccountEmail ??
    data.value.quota?.googleAccountEmail ??
    null,
);

/* The log is shared with Bing: Google's last activity skips its events. */
const lastGoogleActivity = computed(() => {
  const items = data.value.events?.items ?? [];
  const isGoogle = (event: { type?: string }) =>
    !event.type?.startsWith("bing-");
  if (items.length) return items.find(isGoogle) ?? null;
  const last = data.value.lastActivity;
  return last && isGoogle(last) ? last : null;
});
const lastActivityText = computed(() =>
  lastGoogleActivity.value
    ? new Date(lastGoogleActivity.value.createdAt).toLocaleString(
        localeTag(locale.value),
      )
    : null,
);

type Tone = "ok" | "warn" | "blue" | "bad" | "neutral";
const DOT_CLASS: Record<Tone, string> = {
  ok: "bg-green",
  warn: "bg-amber",
  blue: "bg-blue",
  bad: "bg-red",
  neutral: "bg-fg-3",
};

const statusKpi = computed<{ tone: Tone; label: string; note: string }>(() => {
  const { backfill } = data.value;
  const done = backfill.levels.filter((l) => l.status === "completed").length;
  const progress = t("searchConsole.sync.progress", {
    done,
    total: backfill.levels.length,
  });
  const last = lastActivityText.value
    ? t("searchConsole.sync.lastSync", { time: lastActivityText.value })
    : t("searchConsole.sync.noActivity");
  const state = (key: string) => t(`searchConsole.sync.state.${key}`);
  if (connectedProperty.value?.reauthRequiredAt) {
    return { tone: "warn", label: state("expired"), note: last };
  }
  switch (backfill.status) {
    case "completed":
      return { tone: "ok", label: state("current"), note: last };
    case "running":
    case "queued":
      return { tone: "blue", label: state("backfill"), note: progress };
    case "failed":
      return { tone: "bad", label: state("failed"), note: last };
    default:
      return { tone: "neutral", label: state("notStarted"), note: last };
  }
});

// What is stored; before the first import, what is about to be fetched.
const rangeKpi = computed(() => {
  const { backfill } = data.value;
  const stored = storedDataRange(backfill.levels, t);
  const planned = connectedProperty.value?.backfillMonths ?? 0;
  const from = stored?.firstDate ?? backfill.plannedStartDate;
  const to = stored?.lastDate ?? backfill.plannedEndDate;
  return {
    value:
      stored?.length ??
      t(
        "searchConsole.sync.months",
        { count: formatInt(planned, locale.value) },
        planned,
      ),
    note:
      from && to
        ? t("searchConsole.sync.range", {
            from: formatSyncDate(from, locale.value),
            to: formatSyncDate(to, locale.value),
          })
        : "-",
  };
});
const quotaValue = computed(() =>
  data.value.quota
    ? `${formatInt(data.value.quota.remaining, locale.value)} / ${formatInt(data.value.quota.limit, locale.value)}`
    : "-",
);
const quotaNote = computed(() =>
  data.value.quota
    ? t("searchConsole.sync.reset", {
        time: new Date(data.value.quota.resetAt).toLocaleString(
          localeTag(locale.value),
        ),
      })
    : "-",
);

const levelRows = computed(() =>
  data.value.backfill.levels.map((level) => {
    const chip = syncLevelChip(level.status, level.percentComplete, t);
    return {
      label: syncLevelName(level.level, t),
      status: chip.label,
      chipTone: chip.tone,
      rows: formatInt(level.rowsSynced, locale.value),
      rowsSort: level.rowsSynced,
      coverage:
        level.firstDate && level.lastDate
          ? `${formatSyncDate(level.firstDate, locale.value)} – ${formatSyncDate(level.lastDate, locale.value)}`
          : "-",
    };
  }),
);
/* The English number format is not one the table can sort. */
const levelSortValue = (row: Record<string, TableCellValue>, key: string) =>
  key === "rows" ? row.rowsSort : undefined;
const chipToneOf = (row: Record<string, unknown>) =>
  row.chipTone as SyncLevelChip["tone"];
const backfillEmptyText = computed(() => {
  if (pending.value) return t("searchConsole.sync.backfillLoading");
  return overviewFailed.value
    ? t("searchConsole.sync.backfillFailed")
    : t("searchConsole.sync.backfillEmpty");
});
const startSync = async () => {
  syncPending.value = true;
  syncMessage.value = "";
  syncError.value = "";
  disconnectError.value = "";

  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/gsc-sync`, {
      method: "POST",
    });
    syncMessage.value = t("searchConsole.sync.started");
    await refresh();
  } catch (error) {
    const message =
      error && typeof error === "object" && "data" in error
        ? (error as { data?: { message?: string } }).data?.message
        : undefined;
    syncError.value =
      message === "No Google Search Console property connected"
        ? t("searchConsole.sync.noProperty")
        : (message ?? t("searchConsole.sync.startFailed"));
  } finally {
    syncPending.value = false;
  }
};

const disconnectGsc = async () => {
  disconnectPending.value = true;
  disconnectError.value = "";
  syncMessage.value = "";
  syncError.value = "";

  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/gsc-connect`, {
      method: "DELETE",
    });
    disconnectDialogOpen.value = false;
    syncMessage.value = t("searchConsole.sync.disconnected");
    await refresh();
  } catch (error) {
    const message =
      error && typeof error === "object" && "data" in error
        ? (error as { data?: { message?: string } }).data?.message
        : undefined;
    disconnectError.value = message ?? t("searchConsole.sync.disconnectFailed");
  } finally {
    disconnectPending.value = false;
  }
};
</script>

<template>
  <div class="space-y-6" data-settings-google>
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
          {{ $t("searchPerformance.source.google") }}
        </h2>
        <template v-if="connectedProperty">
          <p class="mt-1.5 truncate font-mono text-sm text-fg">
            {{ connectedProperty.propertyUrl }}
          </p>
          <p v-if="connectedAccount" class="mt-0.5 truncate text-sm text-fg-2">
            {{
              $t("searchConsole.sync.account", { account: connectedAccount })
            }}
          </p>
        </template>
      </div>
      <div v-if="connectedProperty" class="flex items-center gap-2">
        <AppCapabilityGate
          capability="project.write"
          :label="$t('searchConsole.sync.now')"
        >
          <Button
            variant="outline"
            :loading="syncPending"
            :disabled="!canRunSync"
            @click="startSync"
          >
            <Icon name="lucide:refresh-cw" class="size-4" aria-hidden="true" />
            {{ $t("searchConsole.sync.now") }}
          </Button>
        </AppCapabilityGate>
        <AppCapabilityGate capability="google.connect">
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button
                variant="outline"
                size="icon"
                :aria-label="$t('searchConsole.sync.moreActions')"
              >
                <Icon
                  name="lucide:ellipsis"
                  class="size-4"
                  aria-hidden="true"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-52">
              <DropdownMenuItem v-if="showReconnectAction" as-child>
                <a :href="oauthStartHref">
                  <Icon name="lucide:key-round" class="size-3.5" />
                  {{ $t("searchConsole.sync.renew") }}
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem
                class="text-destructive focus:text-destructive"
                @select="disconnectDialogOpen = true"
              >
                <Icon name="lucide:unlink" class="size-3.5" />
                {{ $t("searchConsole.sync.disconnect") }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </AppCapabilityGate>
      </div>
    </div>

    <div
      v-if="syncMessage || syncError || disconnectError"
      class="rounded-md bg-raised px-4 py-3 text-sm"
    >
      <p v-if="syncMessage" class="text-green">{{ syncMessage }}</p>
      <p
        v-if="syncError || disconnectError"
        class="text-destructive"
        role="alert"
      >
        {{ syncError || disconnectError }}
      </p>
    </div>

    <div
      v-if="connectedProperty?.reauthRequiredAt"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
    >
      <p class="text-sm text-amber">
        {{
          $t("searchConsole.sync.expiredSince", {
            date: formatReauthDate(connectedProperty.reauthRequiredAt),
          })
        }}
      </p>
      <AppCapabilityGate
        capability="google.connect"
        :label="$t('searchConsole.sync.reconnect')"
      >
        <a
          :href="oauthStartHref"
          class="shrink-0 rounded-md border border-amber/50 px-3 py-1.5 text-sm font-medium text-amber hover:bg-amber/10"
        >
          {{ $t("searchConsole.sync.reconnect") }}
        </a>
      </AppCapabilityGate>
    </div>

    <template v-if="connectedProperty">
      <RhCard>
        <dl
          class="-mx-[22px] grid grid-cols-2 gap-y-6 md:grid-cols-4 [&>*]:border-l [&>*]:border-line [&>*]:px-[22px] [&>*:first-child]:border-l-0 max-md:[&>*:nth-child(odd)]:border-l-0"
          data-sync-kpis
        >
          <div class="min-w-0">
            <dt class="text-[13.5px] text-fg-2">
              {{ $t("searchConsole.sync.status") }}
            </dt>
            <dd class="mt-1 flex items-center gap-2 text-[17px] text-fg">
              <span
                class="size-2 shrink-0 rounded-full"
                :class="DOT_CLASS[statusKpi.tone]"
                aria-hidden="true"
              />
              {{ statusKpi.label }}
            </dd>
            <dd class="mt-0.5 text-[13.5px] text-fg-2">
              {{ statusKpi.note }}
            </dd>
          </div>
          <div class="min-w-0">
            <dt class="text-[13.5px] text-fg-2">
              {{ $t("gscPeriod.label") }}
            </dt>
            <dd class="mt-1 text-[17px] text-fg">{{ rangeKpi.value }}</dd>
            <dd class="mt-0.5 text-[13.5px] text-fg-2">{{ rangeKpi.note }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="text-[13.5px] text-fg-2">
              {{ $t("searchConsole.sync.stock") }}
            </dt>
            <dd class="mt-1 text-[17px] text-fg">
              {{
                $t("searchConsole.sync.rows", {
                  count: formatInt(data.backfill.rowsSynced, locale),
                })
              }}
            </dd>
            <dd class="mt-0.5 text-[13.5px] text-fg-2">
              {{
                $t("searchConsole.sync.levels", {
                  count: data.backfill.levels.length,
                })
              }}
            </dd>
          </div>
          <div class="min-w-0">
            <dt class="text-[13.5px] text-fg-2">
              {{ $t("searchConsole.sync.quota") }}
            </dt>
            <dd class="mt-1 text-[17px] text-fg">{{ quotaValue }}</dd>
            <dd class="mt-0.5 text-[13.5px] text-fg-2">{{ quotaNote }}</dd>
          </div>
        </dl>
      </RhCard>

      <section>
        <h3 class="mb-2 text-[17px] font-medium text-fg">
          {{ $t("searchConsole.sync.dataLevels") }}
        </h3>
        <div class="overflow-hidden rounded-xl bg-card shadow-card">
          <div class="overflow-x-auto">
            <AppPrototypeDataTable
              appearance="rh"
              :columns="[
                { key: 'label', label: $t('searchConsole.sync.level') },
                { key: 'status', label: $t('searchConsole.sync.status') },
                {
                  key: 'rows',
                  label: $t('searchConsole.sync.rowsColumn'),
                  align: 'right',
                },
                {
                  key: 'coverage',
                  label: $t('searchConsole.sync.coverage'),
                  align: 'right',
                },
              ]"
              :rows="levelRows"
              :sort-value-for="levelSortValue"
              :sort-ascending-label="$t('list.sortAscending')"
              :sort-descending-label="$t('list.sortDescending')"
              :empty-text="backfillEmptyText"
            >
              <template #cell-status="{ row }">
                <RhChip :tone="chipToneOf(row)">
                  {{ row.status }}
                </RhChip>
              </template>
            </AppPrototypeDataTable>
          </div>
        </div>
      </section>
    </template>

    <RhCard v-else-if="pending">
      <p class="text-sm text-fg-2">
        {{ $t("searchConsole.sync.propertyLoading") }}
      </p>
    </RhCard>
    <RhCard v-else-if="overviewFailed">
      <p class="text-sm text-destructive" role="alert">
        {{ $t("searchConsole.sync.statusFailed") }}
      </p>
    </RhCard>
    <RhCard v-else-if="showDisconnectedPropertyState">
      <p class="text-[15px] text-fg">
        {{ $t("searchConsole.sync.notConnected") }}
      </p>
      <p class="mt-1 text-sm text-fg-2">
        {{ $t("searchConsole.sync.connectHint") }}
      </p>
      <AppCapabilityGate
        v-if="showConnectAction"
        capability="google.connect"
        :label="$t('searchConsole.sync.connect')"
        class="mt-4"
      >
        <a
          :href="oauthStartHref"
          class="mt-4 inline-flex h-[34px] items-center gap-[7px] rounded-md bg-fg px-3.5 text-sm font-medium text-on-fg no-underline transition-colors hover:bg-fg/90"
        >
          <Icon name="lucide:link" class="size-4" aria-hidden="true" />
          {{ $t("searchConsole.sync.connect") }}
        </a>
      </AppCapabilityGate>
    </RhCard>

    <div
      v-if="disconnectDialogOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      @click.self="disconnectDialogOpen = false"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="disconnect-gsc-title"
        class="w-full max-w-md rounded-md border border-border bg-background shadow-xl"
      >
        <div class="border-b border-border px-5 py-4">
          <div class="flex items-center gap-3">
            <span
              class="flex size-9 items-center justify-center rounded-md bg-destructive/15 text-destructive"
            >
              <Icon
                name="lucide:triangle-alert"
                class="size-5"
                aria-hidden="true"
              />
            </span>
            <div class="min-w-0">
              <h2 id="disconnect-gsc-title" class="text-sm font-semibold">
                {{ $t("searchConsole.sync.disconnectTitle") }}
              </h2>
              <p class="mt-1 truncate text-xs text-muted-foreground">
                {{
                  connectedProperty?.propertyUrl ??
                  $t("searchConsole.sync.connectedProperty")
                }}
              </p>
            </div>
          </div>
        </div>

        <div class="space-y-3 px-5 py-4 text-sm text-muted-foreground">
          <p>{{ $t("searchConsole.sync.disconnectText") }}</p>
          <p class="text-destructive">
            {{ $t("searchConsole.sync.disconnectWarning") }}
          </p>
        </div>

        <div class="flex justify-end gap-2 border-t border-border px-5 py-4">
          <Button
            variant="outline"
            :disabled="disconnectPending"
            @click="disconnectDialogOpen = false"
          >
            {{ $t("detail.common.cancel") }}
          </Button>
          <Button
            variant="destructive"
            :loading="disconnectPending"
            @click="disconnectGsc"
          >
            {{ $t("searchConsole.sync.disconnect") }}
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
