<script setup lang="ts">
import {
  bingActions,
  bingState,
  type BingStatus,
} from "~/composables/useBingStatus";
import { localeTag } from "~~/shared/utils/locale-tag";
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { formatInt } from "~/utils/prototype-format";
import { formatSyncDate } from "~/utils/project-syncs-state";
import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

/**
 * The Bing half of the Search Performance settings: the site, its sync state,
 * the newest run of each dataset, connect, reconnect and disconnect. The sync
 * log below both sources belongs to the page.
 */
const props = defineProps<{
  projectId: string;
  status: BingStatus | null;
  pending: boolean;
  failed: boolean;
  /** `?bing=missing-refresh-token` from the OAuth return. */
  problem?: string | null;
}>();
const emit = defineEmits<{ refresh: [] }>();

const { t, locale } = useI18n();
const projectId = props.projectId;

const oauthStartHref = computed(() =>
  withOAuthLocale(
    `/api/bing/oauth-start?projectCuid=${encodeURIComponent(projectId)}&returnTo=settings-bing`,
    locale.value,
  ),
);

const actions = computed(() => bingActions(props.status));
const connected = computed(() => props.status?.connected === true);
const state = computed(() =>
  props.status?.connected ? bingState(props.status) : null,
);
const reauth = computed(() => props.status?.gate === "reauth");

const syncPending = ref(false);
const syncMessage = ref("");
const syncError = ref("");
const disconnectPending = ref(false);
const disconnectError = ref("");
const disconnectDialogOpen = ref(false);

const DOT_CLASS = {
  ok: "bg-green",
  warn: "bg-amber",
  blue: "bg-blue",
  bad: "bg-red",
  neutral: "bg-fg-3",
} as const;

const shortTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString(localeTag(locale.value), {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

const reauthDate = computed(() =>
  props.status?.reauthRequiredAt
    ? new Date(props.status.reauthRequiredAt).toLocaleDateString(
        localeTag(locale.value),
        { day: "2-digit", month: "2-digit", year: "numeric" },
      )
    : "",
);

const DATASETS = [
  "traffic",
  "queries",
  "pages",
  "crawl",
  "issues",
  "links",
] as const;

const runs = computed(
  () =>
    new Map((props.status?.datasets ?? []).map((run) => [run.dataset, run])),
);
const written = computed(() =>
  (props.status?.datasets ?? []).reduce((sum, run) => sum + run.rowsWritten, 0),
);

/* What may be submitted today. Asked in the browser, once the site can submit:
   the answer comes from Bing and must not hold the page back. */
type Quota = { remaining: number | null; limit: number | null };
const quotaAsked = computed(
  () =>
    connected.value &&
    !reauth.value &&
    props.status?.site?.canSubmit !== false &&
    props.status?.configured === true,
);
const { data: quota } = useAsyncData(
  `bing-quota-settings:${projectId}`,
  async () =>
    quotaAsked.value
      ? $fetch<Quota>(
          `/api/projects/${encodeURIComponent(projectId)}/bing/quota`,
        )
      : null,
  {
    server: false,
    lazy: true,
    default: () => null,
    watch: [quotaAsked],
  },
);

const statusTile = computed(() => {
  if (!props.status || !state.value) return null;
  const last = props.status.lastSyncAt
    ? t("bing.settings.lastSync", { time: shortTime(props.status.lastSyncAt) })
    : t("bing.settings.noSync");
  const done = props.status.datasets.filter(
    (run) => run.status === "ok",
  ).length;
  const note =
    state.value.key === "current"
      ? `${t("bing.settings.datasetsDone", { done, total: DATASETS.length })}, ${last}`
      : last;
  return {
    tone: state.value.tone,
    label: t(
      `bing.settings.status${state.value.key[0]!.toUpperCase()}${state.value.key.slice(1)}`,
    ),
    note,
  };
});

const periodTile = computed(() => {
  const through = props.status?.dataThrough.traffic;
  return {
    value: through
      ? t("bing.settings.dataThrough", {
          date: formatSyncDate(through, locale.value),
        })
      : "-",
    note: t("bing.sync.dataset.traffic"),
  };
});

const writtenTile = computed(() => ({
  value: t("bing.settings.rows", {
    count: formatInt(written.value, locale.value),
  }),
  note: t("bing.settings.datasetCount", {
    count: props.status?.datasets.length ?? 0,
  }),
}));

const submissionTile = computed(() => {
  if (reauth.value) {
    return { value: "-", note: t("bing.settings.submissionAfter") };
  }
  if (props.status?.site?.canSubmit === false) {
    return { value: "-", note: t("bing.settings.submissionNoWrite") };
  }
  const free = quota.value?.remaining;
  if (free === null || free === undefined) return { value: "-", note: "" };
  return {
    value: t("bing.settings.submissionToday", {
      count: formatInt(free, locale.value),
    }),
    note: quota.value?.limit
      ? t("bing.settings.submissionOf", {
          limit: formatInt(quota.value.limit, locale.value),
        })
      : "",
  };
});

const scopeLabel = computed(() => {
  const canSubmit = props.status?.site?.canSubmit;
  if (canSubmit === true) return t("bing.settings.scopeWrite");
  if (canSubmit === false) return t("bing.settings.scopeRead");
  return null;
});

const runChip = (dataset: string) => {
  if (reauth.value) {
    return { tone: "warn" as const, label: t("bing.sync.status.waiting") };
  }
  const run = runs.value.get(dataset);
  if (!run) return null;
  const tones = {
    ok: "ok",
    failed: "bad",
    running: "blue",
    skipped: "neutral",
  } as const;
  const tone = tones[run.status as keyof typeof tones] ?? "neutral";
  return { tone, label: t(`bing.sync.status.${run.status}`) };
};

const datasetRows = computed(() =>
  DATASETS.map((dataset) => {
    const run = runs.value.get(dataset);
    const chip = runChip(dataset);
    return {
      label: t(`bing.sync.dataset.${dataset}`),
      status: chip?.label ?? "-",
      chipTone: chip?.tone ?? null,
      rows: run ? formatInt(run.rowsWritten, locale.value) : "-",
      rowsSort: run?.rowsWritten ?? -1,
      last: shortTime(run?.completedAt) ?? "-",
    };
  }),
);
/* The English number format is not one the table can sort. */
const sortValue = (row: Record<string, TableCellValue>, key: string) =>
  key === "rows" ? row.rowsSort : undefined;
const toneOf = (row: Record<string, unknown>) =>
  row.chipTone as "ok" | "warn" | "blue" | "bad" | "neutral" | null;

const message = (error: unknown) =>
  error && typeof error === "object" && "data" in error
    ? (error as { data?: { message?: string } }).data?.message
    : undefined;

const startSync = async () => {
  syncPending.value = true;
  syncMessage.value = "";
  syncError.value = "";
  disconnectError.value = "";
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/bing/sync`, {
      method: "POST",
    });
    syncMessage.value = t("bing.settings.started");
    emit("refresh");
  } catch (error) {
    syncError.value =
      message(error) === "bing_sync_in_progress"
        ? t("bing.settings.inProgress")
        : t("bing.settings.startFailed");
  } finally {
    syncPending.value = false;
  }
};

const disconnect = async () => {
  disconnectPending.value = true;
  disconnectError.value = "";
  syncMessage.value = "";
  syncError.value = "";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/bing/connect`,
      {
        method: "DELETE",
      },
    );
    disconnectDialogOpen.value = false;
    syncMessage.value = t("bing.settings.disconnected");
    emit("refresh");
  } catch {
    disconnectError.value = t("bing.settings.disconnectFailed");
  } finally {
    disconnectPending.value = false;
  }
};

const connectLinkClass =
  "inline-flex h-[34px] items-center gap-[7px] rounded-md bg-fg px-3.5 text-sm font-medium text-on-fg no-underline transition-colors hover:bg-fg/90";
</script>

<template>
  <div class="space-y-6" data-settings-bing>
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
          {{ $t("bing.name") }}
        </h2>
        <template v-if="connected && status">
          <p class="mt-1.5 truncate font-mono text-sm text-fg">
            {{ status.site?.url }}
          </p>
          <p
            v-if="status.connection"
            class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fg-2"
          >
            <span class="truncate">
              {{
                $t("bing.settings.account", {
                  account: status.connection.accountEmail,
                })
              }}
            </span>
            <RhChip v-if="scopeLabel">{{ scopeLabel }}</RhChip>
          </p>
        </template>
      </div>
      <div v-if="connected" class="flex items-center gap-2">
        <AppCapabilityGate
          v-if="actions.sync"
          capability="project.write"
          :label="$t('bing.settings.syncNow')"
        >
          <Button variant="outline" :loading="syncPending" @click="startSync">
            <Icon name="lucide:refresh-cw" class="size-4" aria-hidden="true" />
            {{ $t("bing.settings.syncNow") }}
          </Button>
        </AppCapabilityGate>
        <AppCapabilityGate
          v-else-if="reauth && actions.reconnect"
          capability="google.connect"
          :label="$t('bing.reconnect')"
        >
          <a
            :href="oauthStartHref"
            class="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-background px-4 text-sm font-medium text-fg no-underline hover:bg-accent"
          >
            <Icon name="lucide:key-round" class="size-4" aria-hidden="true" />
            {{ $t("bing.reconnect") }}
          </a>
        </AppCapabilityGate>
        <AppCapabilityGate capability="google.connect">
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button
                variant="outline"
                size="icon"
                :aria-label="$t('bing.settings.moreActions')"
              >
                <Icon
                  name="lucide:ellipsis"
                  class="size-4"
                  aria-hidden="true"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-52">
              <DropdownMenuItem v-if="actions.reconnect && !reauth" as-child>
                <a :href="oauthStartHref">
                  <Icon name="lucide:key-round" class="size-3.5" />
                  {{ $t("bing.reconnect") }}
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem
                class="text-destructive focus:text-destructive"
                @select="disconnectDialogOpen = true"
              >
                <Icon name="lucide:unlink" class="size-3.5" />
                {{ $t("bing.settings.disconnect") }}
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

    <p
      v-if="problem === 'missing-refresh-token'"
      class="rounded-md bg-amber-bg px-4 py-3 text-sm text-amber"
      role="alert"
    >
      {{ $t("bing.settings.errors.missingRefreshToken") }}
    </p>
    <p
      v-else-if="problem === 'sign-in-expired'"
      class="rounded-md bg-amber-bg px-4 py-3 text-sm text-amber"
      role="alert"
    >
      {{ $t("bing.settings.errors.signInExpired") }}
    </p>

    <div
      v-if="connected && reauth"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
    >
      <p class="text-sm text-amber">
        {{ $t("bing.gate.expired", { date: reauthDate }) }}
      </p>
      <AppCapabilityGate v-if="actions.reconnect" capability="google.connect">
        <a
          :href="oauthStartHref"
          class="shrink-0 rounded-md border border-amber/50 px-3 py-1.5 text-sm font-medium text-amber hover:bg-amber/10"
        >
          {{ $t("bing.reconnect") }}
        </a>
      </AppCapabilityGate>
    </div>

    <template v-if="connected && status && statusTile">
      <RhCard>
        <dl
          class="-mx-[22px] grid grid-cols-2 gap-y-6 md:grid-cols-4 [&>*]:border-l [&>*]:border-line [&>*]:px-[22px] [&>*:first-child]:border-l-0 max-md:[&>*:nth-child(odd)]:border-l-0"
          data-bing-kpis
        >
          <div class="min-w-0">
            <dt class="text-[13.5px] text-fg-2">
              {{ $t("bing.settings.status") }}
            </dt>
            <dd class="mt-1 flex items-center gap-2 text-[17px] text-fg">
              <span
                class="size-2 shrink-0 rounded-full"
                :class="DOT_CLASS[statusTile.tone]"
                aria-hidden="true"
              />
              {{ statusTile.label }}
            </dd>
            <dd class="mt-0.5 text-[13.5px] text-fg-2">
              {{ statusTile.note }}
            </dd>
          </div>
          <div class="min-w-0">
            <dt class="text-[13.5px] text-fg-2">
              {{ $t("bing.settings.period") }}
            </dt>
            <dd class="mt-1 text-[17px] text-fg">{{ periodTile.value }}</dd>
            <dd class="mt-0.5 text-[13.5px] text-fg-2">
              {{ periodTile.note }}
            </dd>
          </div>
          <div class="min-w-0">
            <dt class="text-[13.5px] text-fg-2">
              {{ $t("bing.settings.written") }}
            </dt>
            <dd class="mt-1 text-[17px] text-fg">{{ writtenTile.value }}</dd>
            <dd class="mt-0.5 text-[13.5px] text-fg-2">
              {{ writtenTile.note }}
            </dd>
          </div>
          <div class="min-w-0">
            <dt class="text-[13.5px] text-fg-2">
              {{ $t("bing.settings.submission") }}
            </dt>
            <dd class="mt-1 text-[17px] text-fg">{{ submissionTile.value }}</dd>
            <dd class="mt-0.5 text-[13.5px] text-fg-2">
              {{ submissionTile.note }}
            </dd>
          </div>
        </dl>
      </RhCard>

      <section>
        <h3 class="mb-2 text-[17px] font-medium text-fg">
          {{ $t("bing.settings.datasets") }}
        </h3>
        <div class="overflow-hidden rounded-xl bg-card shadow-card">
          <div class="overflow-x-auto">
            <AppPrototypeDataTable
              appearance="rh"
              :columns="[
                { key: 'label', label: $t('bing.settings.dataset') },
                { key: 'status', label: $t('bing.settings.status') },
                {
                  key: 'rows',
                  label: $t('bing.settings.rowsColumn'),
                  align: 'right',
                },
                {
                  key: 'last',
                  label: $t('bing.settings.lastFetch'),
                  align: 'right',
                },
              ]"
              :rows="datasetRows"
              :sort-value-for="sortValue"
              :sort-ascending-label="$t('list.sortAscending')"
              :sort-descending-label="$t('list.sortDescending')"
              :empty-text="$t('bing.noData')"
            >
              <template #cell-status="{ row }">
                <RhChip v-if="toneOf(row)" :tone="toneOf(row)!">
                  {{ row.status }}
                </RhChip>
                <template v-else>-</template>
              </template>
            </AppPrototypeDataTable>
          </div>
        </div>
      </section>
    </template>

    <RhCard v-else-if="pending">
      <p class="text-sm text-fg-2">{{ $t("bing.loading") }}</p>
    </RhCard>
    <RhCard v-else-if="failed">
      <p class="text-sm text-destructive" role="alert">
        {{ $t("bing.settings.statusFailedLoad") }}
      </p>
    </RhCard>
    <RhCard v-else-if="actions.notConfigured">
      <p class="text-[15px] text-fg">
        {{ $t("bing.settings.errors.notConfigured") }}
      </p>
    </RhCard>
    <RhCard v-else-if="actions.connect">
      <div class="py-3">
        <p class="text-[15px] font-medium text-fg">
          {{ $t("bing.notConnected") }}
        </p>
        <p class="mt-1 text-sm text-fg-2">
          {{ $t("bing.notConnectedText") }}
        </p>
        <AppCapabilityGate
          capability="google.connect"
          :label="$t('bing.connect')"
          class="mt-4"
        >
          <a :href="oauthStartHref" :class="[connectLinkClass, 'mt-4']">
            <Icon name="lucide:plug" class="size-4" aria-hidden="true" />
            {{ $t("bing.connect") }}
          </a>
        </AppCapabilityGate>
      </div>
    </RhCard>

    <Dialog v-model:open="disconnectDialogOpen">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{{ $t("bing.settings.disconnectTitle") }}</DialogTitle>
          <DialogDescription>
            {{ status?.site?.url }}
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-3 text-sm text-fg-2">
          <p>{{ $t("bing.settings.disconnectText") }}</p>
          <p class="text-destructive">
            {{ $t("bing.settings.disconnectWarning") }}
          </p>
        </div>
        <p v-if="disconnectError" class="text-sm text-destructive" role="alert">
          {{ disconnectError }}
        </p>
        <DialogFooter>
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
            @click="disconnect"
          >
            {{ $t("bing.settings.disconnect") }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
