<script setup lang="ts">
import { formatInt } from "~/utils/prototype-format";
import {
  canStartSync,
  shouldShowConnectAction,
  shouldShowDisconnectedPropertyState,
  shouldShowReconnectAction,
} from "~/utils/project-syncs-state";

definePageMeta({ middleware: "auth", layout: "app", title: "Syncs" });

type SyncStatus =
  | "not-connected"
  | "not-started"
  | "queued"
  | "running"
  | "completed"
  | "failed";

type SyncLogEvent = {
  id: number;
  cuid: string;
  type: string;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

type SyncOverview = {
  projectId: number;
  property: {
    id: number;
    cuid: string;
    propertyUrl: string;
    propertyType: string;
    backfillMonths: number;
    lastSyncStatus: string;
    googleAccountEmail: string | null;
    /**
     * ISO timestamp of when Google last refused this connection's refresh
     * token, or null when healthy. Not the access-token expiry — that is an
     * hour away at all times and refreshes itself, so it would be permanent
     * noise. This is the one the user has to act on.
     */
    reauthRequiredAt: string | null;
  } | null;
  quota: {
    googleAccountEmail: string;
    limit: number;
    windowSeconds: number;
    remaining: number;
    resetAt: string;
    allowed: boolean;
  } | null;
  backfill: {
    configuredMonths: number | null;
    plannedStartDate: string | null;
    plannedEndDate: string | null;
    status: SyncStatus;
    currentTask: string | null;
    currentLevel: string | null;
    percentComplete: number | null;
    rowsSynced: number;
    levels: Array<{
      level: string;
      label: string;
      status: Exclude<SyncStatus, "not-connected">;
      percentComplete: number | null;
      rowsSynced: number;
      firstDate: string | null;
      lastDate: string | null;
      lastActivityAt: string | null;
    }>;
  };
  lastActivity: SyncLogEvent | null;
  events: {
    items: SyncLogEvent[];
    nextCursor: number | null;
  };
};

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const { events: projectEvents, error: eventsError } =
  useProjectEvents(projectId);

const crumbs = computed(() => [
  { label: "Übersicht", to: localePath(`/project/${projectId}`) },
  {
    label: "Project Settings",
    to: localePath(`/project/${projectId}/settings`),
  },
  { label: "Syncs" },
]);

const emptyOverview = (): SyncOverview => ({
  projectId: 0,
  property: null,
  quota: null,
  backfill: {
    configuredMonths: null,
    plannedStartDate: null,
    plannedEndDate: null,
    status: "not-connected",
    currentTask: null,
    currentLevel: null,
    percentComplete: null,
    rowsSynced: 0,
    levels: [],
  },
  lastActivity: null,
  events: { items: [], nextCursor: null },
});

/* Without the cookie the server render gets a 401 for a connected property. */
const overviewHeaders = import.meta.server
  ? useRequestHeaders(["cookie"])
  : undefined;

const {
  data,
  pending,
  refresh,
  error: overviewError,
} = await useAsyncData(
  `project-syncs:${projectId}`,
  () =>
    $fetch<SyncOverview>(
      `/api/projects/${encodeURIComponent(projectId)}/syncs`,
      { headers: overviewHeaders },
    ),
  {
    default: emptyOverview,
  },
);

const syncPending = ref(false);
const syncMessage = ref("");
const syncError = ref("");
const disconnectPending = ref(false);
const disconnectError = ref("");
const disconnectDialogOpen = ref(false);
const logItems = ref<SyncLogEvent[]>([]);
const logNextCursor = ref<number | null>(null);
const logPending = ref(false);
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  data,
  (value) => {
    logItems.value = value.events.items;
    logNextCursor.value = value.events.nextCursor;
  },
  { immediate: true },
);

watch(
  () => projectEvents.value.at(-1)?.timestamp,
  (timestamp) => {
    if (!timestamp) return;
    // A crawl reports every second and changes nothing on this page.
    if (projectEvents.value.at(-1)?.type.startsWith("audit-")) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      void refresh();
    }, 1000);
  },
);

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});

const connectedProperty = computed(() => data.value.property);

const formatReauthDate = (iso: string) =>
  new Date(iso).toLocaleDateString("de-DE", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
const hasConnectedProperty = computed(() => connectedProperty.value !== null);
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
const quotaText = computed(() =>
  data.value.quota
    ? `${formatInt(data.value.quota.remaining)} / ${formatInt(data.value.quota.limit)}`
    : "-",
);
const quotaResetText = computed(() =>
  data.value.quota
    ? new Date(data.value.quota.resetAt).toLocaleString("de-DE")
    : "-",
);
const lastActivityText = computed(() =>
  data.value.lastActivity
    ? new Date(data.value.lastActivity.createdAt).toLocaleString("de-DE")
    : "-",
);
const backfillRangeText = computed(() =>
  data.value.backfill.plannedStartDate && data.value.backfill.plannedEndDate
    ? `${data.value.backfill.plannedStartDate} bis ${data.value.backfill.plannedEndDate}`
    : "-",
);
const currentTaskText = computed(() => {
  const task = data.value.backfill.currentTask;
  const percent = data.value.backfill.percentComplete;
  if (!task) return "-";
  return typeof percent === "number"
    ? `${task}: ${Math.round(percent)} %`
    : task;
});
const levelRows = computed(() =>
  data.value.backfill.levels.map((level) => ({
    label: level.label,
    status: statusLabel(level.status),
    rows: formatInt(level.rowsSynced),
    coverage:
      level.firstDate && level.lastDate
        ? `${level.firstDate} bis ${level.lastDate}`
        : "-",
  })),
);
const backfillEmptyText = computed(() => {
  if (pending.value) return "Backfill-Daten werden geladen.";
  return overviewFailed.value
    ? "Backfill-Daten konnten nicht geladen werden."
    : "Noch keine Backfill-Daten vorhanden.";
});
const logRows = computed(() =>
  logItems.value.map((event) => ({
    time: new Date(event.createdAt).toLocaleString("de-DE"),
    type: event.type,
    title: event.title,
    detail: event.detail ?? "-",
  })),
);
const logEmptyText = computed(() => {
  if (pending.value) return "Sync-Ereignisse werden geladen.";
  return overviewFailed.value
    ? "Sync-Ereignisse konnten nicht geladen werden."
    : "Noch keine Sync-Ereignisse protokolliert.";
});

function statusLabel(
  status: SyncStatus | Exclude<SyncStatus, "not-connected">,
) {
  const labels: Record<string, string> = {
    "not-connected": "nicht verbunden",
    "not-started": "nicht gestartet",
    queued: "wartet",
    running: "läuft",
    completed: "abgeschlossen",
    failed: "fehlgeschlagen",
  };
  return labels[status] ?? status;
}

const loadOlderEvents = async () => {
  if (!logNextCursor.value || logPending.value) return;
  logPending.value = true;

  try {
    const page = await $fetch<SyncOverview["events"]>(
      `/api/projects/${encodeURIComponent(projectId)}/syncs/events`,
      {
        query: {
          cursor: logNextCursor.value,
          limit: 50,
        },
      },
    );
    logItems.value = [...logItems.value, ...page.items];
    logNextCursor.value = page.nextCursor;
  } finally {
    logPending.value = false;
  }
};

const startSync = async () => {
  syncPending.value = true;
  syncMessage.value = "";
  syncError.value = "";
  disconnectError.value = "";

  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/gsc-sync`, {
      method: "POST",
    });
    syncMessage.value = "Sync gestartet.";
    await refresh();
  } catch (error) {
    const message =
      error && typeof error === "object" && "data" in error
        ? (error as { data?: { message?: string } }).data?.message
        : undefined;
    syncError.value =
      message === "No Google Search Console property connected"
        ? "Keine GSC-Property verbunden."
        : (message ?? "Sync konnte nicht gestartet werden.");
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
    syncMessage.value = "GSC-Verbindung gelöscht.";
    await refresh();
  } catch (error) {
    const message =
      error && typeof error === "object" && "data" in error
        ? (error as { data?: { message?: string } }).data?.message
        : undefined;
    disconnectError.value =
      message ?? "GSC-Verbindung konnte nicht gelöscht werden.";
  } finally {
    disconnectPending.value = false;
  }
};
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Syncs" :crumbs="crumbs" />

    <section class="prototype-content space-y-4">
      <AppPrototypeToolbar>
        <template #actions>
          <a
            v-if="showConnectAction"
            :href="`/api/gsc/oauth-start?projectCuid=${encodeURIComponent(projectId)}&returnTo=settings-syncs`"
            class="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-all hover:bg-primary/90"
          >
            <Icon name="lucide:link" class="size-4" aria-hidden="true" />
            GSC verbinden
          </a>
          <Button
            v-if="hasConnectedProperty"
            variant="outline"
            @click="disconnectDialogOpen = true"
          >
            <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
            Verbindung löschen
          </Button>
          <a
            v-if="showReconnectAction"
            :href="`/api/gsc/oauth-start?projectCuid=${encodeURIComponent(projectId)}&returnTo=settings-syncs`"
            class="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-all hover:bg-accent hover:text-accent-foreground"
          >
            <Icon name="lucide:key-round" class="size-4" aria-hidden="true" />
            Verbindung aktualisieren
          </a>
          <Button
            variant="outline"
            :loading="syncPending"
            :disabled="!canRunSync"
            @click="startSync"
          >
            <Icon name="lucide:refresh-cw" class="size-4" aria-hidden="true" />
            Sync starten
          </Button>
        </template>
      </AppPrototypeToolbar>

      <div
        v-if="syncMessage || syncError || disconnectError || eventsError"
        class="rounded-md border border-border bg-secondary px-4 py-3 text-sm"
      >
        <p v-if="syncMessage" class="text-success">{{ syncMessage }}</p>
        <p
          v-if="syncError || disconnectError || eventsError"
          class="text-destructive"
        >
          {{ syncError || disconnectError || eventsError }}
        </p>
      </div>

      <div class="prototype-card overflow-hidden">
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">Search Console Property</h2>
        </div>
        <div
          v-if="connectedProperty?.reauthRequiredAt"
          class="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/40 bg-amber-500/10 px-4 py-3"
        >
          <p class="text-sm text-amber-800 dark:text-amber-300">
            Der Zugriff auf Google Search Console ist seit
            {{ formatReauthDate(connectedProperty.reauthRequiredAt) }}
            widerrufen oder abgelaufen. Die Synchronisierung ist gestoppt, bis
            die Verbindung erneuert wird.
          </p>
          <a
            :href="`/api/gsc/oauth-start?projectCuid=${encodeURIComponent(projectId)}&returnTo=settings-syncs`"
            class="shrink-0 rounded-sm border border-amber-500/50 px-3 py-1.5 text-sm font-medium text-amber-900 hover:bg-amber-500/20 dark:text-amber-200"
          >
            Neu verbinden
          </a>
        </div>
        <div v-if="connectedProperty" class="grid gap-4 p-4 md:grid-cols-3">
          <div class="min-w-0 md:col-span-2">
            <p class="text-xs text-muted-foreground">Property</p>
            <p class="mt-1 truncate text-sm font-medium">
              {{ connectedProperty.propertyUrl }}
            </p>
            <p
              v-if="connectedAccount"
              class="mt-1 truncate text-xs text-muted-foreground"
            >
              Autorisiert über {{ connectedAccount }}
            </p>
          </div>
          <div>
            <p class="text-xs text-muted-foreground">Status</p>
            <p class="mt-1 text-sm font-medium">
              {{ statusLabel(data.backfill.status) }}
            </p>
          </div>
          <div>
            <p class="text-xs text-muted-foreground">Backfill</p>
            <p class="mt-1 text-sm font-medium">
              letzte {{ formatInt(connectedProperty.backfillMonths) }} Monate
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ backfillRangeText }}
            </p>
          </div>
          <div>
            <p class="text-xs text-muted-foreground">Datenbestand</p>
            <p class="mt-1 text-sm font-medium">
              {{ formatInt(data.backfill.rowsSynced) }} Zeilen
            </p>
          </div>
          <div>
            <p class="text-xs text-muted-foreground">Letzte Aktivität</p>
            <p class="mt-1 text-sm font-medium">{{ lastActivityText }}</p>
          </div>
          <div>
            <p class="text-xs text-muted-foreground">Quota</p>
            <p class="mt-1 text-sm font-medium">{{ quotaText }}</p>
            <p class="mt-1 text-xs text-muted-foreground">
              Reset {{ quotaResetText }}
            </p>
          </div>
          <div class="md:col-span-2">
            <p class="text-xs text-muted-foreground">Aktuelle Aufgabe</p>
            <p class="mt-1 text-sm font-medium">{{ currentTaskText }}</p>
          </div>
        </div>
        <div v-else-if="pending" class="p-4 text-sm text-muted-foreground">
          Search-Console-Property wird geladen.
        </div>
        <p
          v-else-if="overviewFailed"
          class="p-4 text-sm text-destructive"
          role="alert"
        >
          Der Sync-Status konnte nicht geladen werden.
        </p>
        <div
          v-else-if="showDisconnectedPropertyState"
          class="p-4 text-sm text-muted-foreground"
        >
          Keine Search-Console-Property verbunden.
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">Backfill Status</h2>
        </div>
        <AppPrototypeDataTable
          :columns="[
            { key: 'label', label: 'Element' },
            { key: 'status', label: 'Status' },
            { key: 'rows', label: 'Zeilen', align: 'right' },
            { key: 'coverage', label: 'Abdeckung', align: 'right' },
          ]"
          :rows="levelRows"
          :empty-text="backfillEmptyText"
        />
      </div>

      <div class="prototype-card overflow-hidden">
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">Sync Log</h2>
        </div>
        <AppPrototypeDataTable
          :columns="[
            { key: 'time', label: 'Zeit' },
            { key: 'type', label: 'Typ' },
            { key: 'title', label: 'Ereignis' },
            { key: 'detail', label: 'Detail', align: 'right' },
          ]"
          :rows="logRows"
          :empty-text="logEmptyText"
        />
        <div
          v-if="logNextCursor"
          class="flex justify-end border-t border-border p-3"
        >
          <Button
            variant="outline"
            :loading="logPending"
            @click="loadOlderEvents"
          >
            Ältere laden
          </Button>
        </div>
      </div>
    </section>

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
                GSC-Verbindung löschen
              </h2>
              <p class="mt-1 truncate text-xs text-muted-foreground">
                {{ connectedProperty?.propertyUrl ?? "Verbundene Property" }}
              </p>
            </div>
          </div>
        </div>

        <div class="space-y-3 px-5 py-4 text-sm text-muted-foreground">
          <p>
            Dadurch wird die Search-Console-Property dieses Projekts entfernt.
            Neue Syncs sind erst nach einer erneuten Verbindung möglich.
          </p>
          <p class="text-destructive">
            Bereits importierte Search-Console-Daten zu dieser Property werden
            ebenfalls gelöscht. Das Sync-Log des Projekts bleibt erhalten.
          </p>
        </div>

        <div class="flex justify-end gap-2 border-t border-border px-5 py-4">
          <Button
            variant="outline"
            :disabled="disconnectPending"
            @click="disconnectDialogOpen = false"
          >
            Abbrechen
          </Button>
          <Button
            variant="destructive"
            :loading="disconnectPending"
            @click="disconnectGsc"
          >
            Verbindung löschen
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
