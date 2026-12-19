import { toValue, type MaybeRefOrGetter } from "vue";
import type { SyncHealthTone } from "~/utils/project-syncs-state";

/** The answer of `/api/projects/:id/bing/status`. */
export type BingGate = "missing" | "reauth" | "ok";

export type BingDatasetStatus = {
  dataset: string;
  /** Status of the newest run: running, ok, failed or skipped. */
  status: string;
  completedAt: string | null;
  rowsWritten: number;
  errorCode: string | null;
};

export type BingStatus = {
  /** The server has the Bing client settings. */
  configured: boolean;
  connected: boolean;
  site: { url: string; canSubmit: boolean | null } | null;
  connection: { id: number; accountEmail: string } | null;
  gate: BingGate;
  reauthRequiredAt: string | null;
  lastSyncAt: string | null;
  /** queued, running, ok, partial, failed or auth_expired. */
  lastSyncStatus: string | null;
  datasets: BingDatasetStatus[];
  dataThrough: {
    traffic: string | null;
    queries: string | null;
    pages: string | null;
    crawl: string | null;
    links: string | null;
  };
};

/** A Bing site is bound to the project, whether or not its access still works. */
export const isBingConnected = (status: BingStatus | null | undefined) =>
  status?.connected === true;

/** What the settings navigation shows for Bing; a source not connected shows nothing. */
export function bingNavDot(
  status: BingStatus | null | undefined,
): SyncHealthTone | null {
  if (!status?.connected) return null;
  if (status.gate === "reauth" || status.lastSyncStatus === "auth_expired") {
    return "warn";
  }
  if (status.lastSyncStatus === "failed") return "bad";
  return "ok";
}

export type BingStateKey =
  "current" | "expired" | "failed" | "partial" | "running" | "notStarted";

/** The state of the connection as the settings page names it. */
export function bingState(status: BingStatus): {
  key: BingStateKey;
  tone: SyncHealthTone;
} {
  if (status.gate === "reauth" || status.lastSyncStatus === "auth_expired") {
    return { key: "expired", tone: "warn" };
  }
  switch (status.lastSyncStatus) {
    case "failed":
      return { key: "failed", tone: "bad" };
    case "partial":
      return { key: "partial", tone: "warn" };
    case "queued":
    case "running":
      return { key: "running", tone: "blue" };
    case "ok":
      return { key: "current", tone: "ok" };
    default:
      return { key: "notStarted", tone: "neutral" };
  }
}

/** Connect, reconnect and sync actions the settings card may offer. */
export function bingActions(status: BingStatus | null | undefined) {
  const connected = isBingConnected(status);
  const reauth = connected && status?.gate === "reauth";
  const configured = status?.configured === true;
  return {
    /** Nothing is connected and the server can connect: the connect button. */
    connect: !!status && !connected && configured,
    /** Nothing is connected and the server cannot: say so instead. */
    notConfigured: !!status && !connected && !configured,
    reconnect: connected && configured,
    sync: connected && !reauth,
    disconnect: connected,
  };
}

const SEVERITY: Record<SyncHealthTone, number> = {
  neutral: 0,
  ok: 1,
  blue: 2,
  warn: 3,
  bad: 4,
};

/** One dot for Google and Bing together: the one needing attention wins. */
export function searchPerformanceDot(
  ...dots: Array<SyncHealthTone | null>
): SyncHealthTone | null {
  return dots.reduce<SyncHealthTone | null>((worst, dot) => {
    if (!dot) return worst;
    if (!worst) return dot;
    return SEVERITY[dot] > SEVERITY[worst] ? dot : worst;
  }, null);
}

/**
 * The Bing connection of a project. Loaded in the browser and without
 * blocking, so the sidebar and the data pages never wait for it. The key is
 * shared: a refresh on the settings page updates every reader.
 */
export function useBingStatus(projectId: MaybeRefOrGetter<string | undefined>) {
  const asyncData = useAsyncData(
    () => `bing-status:${toValue(projectId) ?? "none"}`,
    async () => {
      const id = toValue(projectId);
      if (!id) return null;
      return $fetch<BingStatus>(
        `/api/projects/${encodeURIComponent(id)}/bing/status`,
      );
    },
    {
      server: false,
      lazy: true,
      default: () => null,
      watch: [() => toValue(projectId)],
    },
  );

  /* A failed request reads as "no Bing": the pages stay what they are today. */
  const connected = computed(() => isBingConnected(asyncData.data.value));

  /* `data` is the answer, `status` the state of the request. */
  return { ...asyncData, connected };
}
