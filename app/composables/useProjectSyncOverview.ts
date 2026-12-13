import type { SyncEventMessage } from "~~/shared/types/sync-events";

export type SyncStatus =
  | "not-connected"
  | "not-started"
  | "queued"
  | "running"
  | "completed"
  | "failed";

export type SyncLogEvent = {
  id: number;
  cuid: string;
  type: string;
  /** Null for a row without a code: `title` and `detail` are shown then. */
  message: SyncEventMessage | null;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

export type SyncOverview = {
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
    currentLevel: string | null;
    percentComplete: number | null;
    rowsSynced: number;
    levels: Array<{
      level: string;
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

const emptyOverview = (): SyncOverview => ({
  projectId: 0,
  property: null,
  quota: null,
  backfill: {
    configuredMonths: null,
    plannedStartDate: null,
    plannedEndDate: null,
    status: "not-connected",
    currentLevel: null,
    percentComplete: null,
    rowsSynced: 0,
    levels: [],
  },
  lastActivity: null,
  events: { items: [], nextCursor: null },
});

/**
 * The Search Console sync overview of a project. The settings navigation and
 * the sync sub-page share the key, so one request serves both and a refresh on
 * the page updates the navigation dot too.
 */
export function useProjectSyncOverview(projectId: string) {
  /* Without the cookie the server render gets a 401 for a connected property. */
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;

  return useAsyncData(
    `project-syncs:${projectId}`,
    () =>
      $fetch<SyncOverview>(
        `/api/projects/${encodeURIComponent(projectId)}/syncs`,
        { headers },
      ),
    { default: emptyOverview },
  );
}
