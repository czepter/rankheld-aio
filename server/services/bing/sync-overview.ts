import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import * as bingSyncRunRepo from "#server/repositories/bing-sync-run.repo";
import * as syncEventRepo from "#server/repositories/sync-event.repo";
import { ServiceError } from "#server/services/errors";
import { syncEventMessage } from "#server/services/gsc/sync-event-message";
import { gateOfBingSite, type BingGate } from "#server/services/bing/status";
import { requireProjectAccess } from "#server/services/projects/access";
import { enqueueBingSync } from "#server/utils/bing-sync";
import type { SyncEventMessage } from "#shared/types/sync-events";

type BingSyncRunRow = bingSyncRunRepo.BingSyncRunRow;
type BingSyncStatus = NonNullable<bingSiteRepo.BingSiteRow["lastSyncStatus"]>;

const BING_EVENT_TYPES = ["bing-sync-complete", "bing-sync-failed"] as const;
const RECENT_RUNS = 20;
const RECENT_EVENTS = 20;
/** A status of `queued` or `running` older than this is a lost job, not a live one. */
const STALE_ACTIVE_SYNC_MS = 30 * 60_000;

export type BingSyncOverviewRun = {
  dataset: BingSyncRunRow["dataset"];
  trigger: BingSyncRunRow["trigger"];
  status: BingSyncRunRow["status"];
  startedAt: string;
  completedAt: string | null;
  rowsWritten: number;
  rowsSkipped: number;
  errorCode: string | null;
};

export type BingSyncOverviewEvent = {
  id: number;
  cuid: string;
  type: string;
  message: SyncEventMessage | null;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

export type BingSyncOverview = {
  connected: boolean;
  gate: BingGate;
  site: {
    siteUrl: string;
    lastSyncAt: string | null;
    lastSyncStatus: BingSyncStatus | null;
    lastSyncError: string | null;
  } | null;
  /** The newest run of each dataset. */
  datasets: BingSyncOverviewRun[];
  runs: BingSyncOverviewRun[];
  events: BingSyncOverviewEvent[];
};

function mapRun(row: bingSyncRunRepo.BingSyncRunRow): BingSyncOverviewRun {
  return {
    dataset: row.dataset,
    trigger: row.trigger,
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    rowsWritten: row.rowsWritten ?? 0,
    rowsSkipped: row.rowsSkipped ?? 0,
    errorCode: row.errorCode,
  };
}

function mapEvent(row: syncEventRepo.SyncEventRow): BingSyncOverviewEvent {
  return {
    id: row.id,
    cuid: row.cuid,
    type: row.type,
    message: syncEventMessage(row),
    title: row.title,
    detail: row.detail,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * What the Search Performance settings page shows about the Bing sync: the
 * state of the site, the newest run per dataset, the last runs and the Bing
 * entries of the project's sync log. Not connected answers 200 with nulls.
 */
export async function getBingSyncOverview(
  userId: string,
  projectCuid: string,
): Promise<BingSyncOverview> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const row = await bingSiteRepo.findByProjectIdWithConnection(project.id);
  if (!row) {
    return {
      connected: false,
      gate: "missing",
      site: null,
      datasets: [],
      runs: [],
      events: [],
    };
  }

  const [latest, recent, events] = await Promise.all([
    bingSyncRunRepo.listLatestByDataset(row.site.id),
    bingSyncRunRepo.listRecent(row.site.id, RECENT_RUNS),
    syncEventRepo.listByProjectAndTypesPaged(project.id, BING_EVENT_TYPES, {
      limit: RECENT_EVENTS,
    }),
  ]);

  return {
    connected: true,
    gate: gateOfBingSite(row),
    site: {
      siteUrl: row.site.siteUrl,
      lastSyncAt: row.site.lastSyncAt?.toISOString() ?? null,
      lastSyncStatus: row.site.lastSyncStatus ?? null,
      lastSyncError: row.site.lastSyncError,
    },
    datasets: latest.map(mapRun),
    runs: recent.map(mapRun),
    events: events.map(mapEvent),
  };
}

/**
 * Queues a sync on the user's request. Refused while the connection needs a
 * reconnect and while a sync is queued or running, unless that status is old
 * enough to be a job that got lost.
 */
export async function queueBingManualSync(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<{ queued: true }> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
  const row = await bingSiteRepo.findByProjectIdWithConnection(project.id);
  const gate = gateOfBingSite(row);
  if (!row || gate === "missing") {
    throw new ServiceError(409, "bing_not_connected");
  }
  if (gate === "reauth") throw new ServiceError(409, "bing_reauth_required");

  const status = row.site.lastSyncStatus;
  const active = status === "queued" || status === "running";
  if (
    active &&
    now.getTime() - row.site.updatedAt.getTime() < STALE_ACTIVE_SYNC_MS
  ) {
    throw new ServiceError(409, "bing_sync_in_progress");
  }

  await bingSiteRepo.setSyncStatus(row.site.id, { status: "queued" });
  await enqueueBingSync({
    projectId: project.id,
    siteId: row.site.id,
    trigger: "manual",
  });
  return { queued: true };
}
