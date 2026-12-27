import { UnrecoverableError } from "bullmq";

import { getRedis } from "#server/infra/redis";

import {
  loadGscPropertyWithConnection,
  loadLocalDailyRows,
} from "#server/services/gsc/freshness-probe";
import { decryptToken } from "#server/utils/gsc-oauth";
import type { GscQueryRow } from "~~/shared/types/gsc";
import {
  GscClient,
  isGscReauthorizationRequiredError,
} from "../lib/gsc-client";
import { notifyGscAuthExpired } from "../lib/gsc-auth-expired-notification";
import { componentLogger } from "#server/infra/logger";

/**
 * Component logger rather than `jobLogger(job)`: this processor's entry point
 * takes `(params, dependencies)` for its dependency injection, not a BullMQ
 * job, so there is no job object to correlate against. Its lines still carry
 * `projectGscPropertyId`, and the wrapper in queues.ts logs the job's start,
 * completion and failure with the job fields.
 */
const log = componentLogger("gscFreshnessProbe");

const FRESHNESS_WINDOW_DAYS = 5;
const FLOAT_TOLERANCE = 0.0001;

type DailyMetricRow = {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

type FreshnessChange = {
  reason: "new_date" | "changed_data";
  latestRemoteDate: string;
  changedDates: string[];
};

type GscFreshnessProbeJob = {
  id?: string;
  data: {
    projectGscPropertyId: number;
    projectId: number;
    triggeredBy?: string;
  };
};

type GscIncrementalQueue = {
  add: (
    name: string,
    data: {
      projectGscPropertyId: number;
      projectId: number;
      triggeredBy: string;
    },
    options?: {
      attempts?: number;
      backoff?: { type: "exponential"; delay: number };
      priority?: number;
    },
  ) => Promise<unknown>;
};

type GscPropertyWithConnection = {
  id: number;
  projectId: number;
  propertyUrl: string;
  gscConnection: {
    accessTokenEncrypted: string;
    refreshTokenEncrypted: string;
    googleAccountEmail: string;
    reauthRequiredAt?: Date | null;
  } | null;
};

type GscFreshnessProbeDependencies = {
  now?: () => Date;
  loadProperty?: (
    projectGscPropertyId: number,
  ) => Promise<GscPropertyWithConnection | null>;
  queryRemoteDailyRows?: (
    property: GscPropertyWithConnection,
    startDate: string,
    endDate: string,
  ) => Promise<DailyMetricRow[]>;
  loadLocalDailyRows?: (
    projectGscPropertyId: number,
    startDate: string,
    endDate: string,
  ) => Promise<DailyMetricRow[]>;
  queues?: {
    gscIncremental: GscIncrementalQueue;
  };
  notifyAuthExpired?: typeof notifyGscAuthExpired;
};

async function getDefaultQueues() {
  const { queues } = await import("../queues");
  return { gscIncremental: queues.gscIncremental };
}

function formatDate(value: Date) {
  return value.toISOString().split("T")[0] ?? "";
}

function normalizeDateValue(value: string | Date) {
  if (value instanceof Date) return formatDate(value);
  return value;
}

function freshnessWindow(now: Date) {
  const endDate = new Date(now);
  const startDate = new Date(now);
  startDate.setDate(startDate.getDate() - FRESHNESS_WINDOW_DAYS);

  return {
    startDate: formatDate(startDate),
    endDate: formatDate(endDate),
  };
}

function metricsChanged(remote: DailyMetricRow, local: DailyMetricRow) {
  return (
    remote.clicks !== local.clicks ||
    remote.impressions !== local.impressions ||
    Math.abs(remote.ctr - local.ctr) > FLOAT_TOLERANCE ||
    Math.abs(remote.position - local.position) > FLOAT_TOLERANCE
  );
}

export function detectDailyFreshnessChange(args: {
  remoteRows: DailyMetricRow[];
  localRows: DailyMetricRow[];
}): FreshnessChange | null {
  if (args.remoteRows.length === 0) return null;

  const localByDate = new Map(
    args.localRows.map((row) => [normalizeDateValue(row.date), row]),
  );
  const changedDates: string[] = [];
  let hasNewDate = false;

  for (const remoteRow of args.remoteRows) {
    const date = normalizeDateValue(remoteRow.date);
    const localRow = localByDate.get(date);

    if (!localRow) {
      hasNewDate = true;
      changedDates.push(date);
      continue;
    }

    if (metricsChanged(remoteRow, localRow)) {
      changedDates.push(date);
    }
  }

  if (changedDates.length === 0) return null;

  const latestRemoteDate = args.remoteRows
    .map((row) => normalizeDateValue(row.date))
    .sort()
    .at(-1)!;

  return {
    reason: hasNewDate ? "new_date" : "changed_data",
    latestRemoteDate,
    changedDates,
  };
}

function mapGscDailyRows(rows: GscQueryRow[]): DailyMetricRow[] {
  return rows
    .map((row) => ({
      date: row.keys?.[0] ?? "",
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    }))
    .filter((row) => row.date);
}

async function defaultLoadProperty(projectGscPropertyId: number) {
  return await loadGscPropertyWithConnection(projectGscPropertyId);
}

async function defaultQueryRemoteDailyRows(
  property: GscPropertyWithConnection,
  startDate: string,
  endDate: string,
) {
  if (!property.gscConnection) {
    throw new Error(`No GSC connection for property ${property.id}`);
  }

  const connection = property.gscConnection;
  const accessToken = await decryptToken(connection.accessTokenEncrypted);
  const refreshToken = await decryptToken(connection.refreshTokenEncrypted);
  const client = new GscClient(
    accessToken,
    refreshToken,
    getRedis(),
    connection.googleAccountEmail,
  );

  const rows = await client.query(
    property.propertyUrl,
    "daily",
    startDate,
    endDate,
    0,
    property.id,
  );

  return mapGscDailyRows(rows);
}

async function defaultLoadLocalDailyRows(
  projectGscPropertyId: number,
  startDate: string,
  endDate: string,
) {
  const rows = await loadLocalDailyRows(
    projectGscPropertyId,
    startDate,
    endDate,
  );

  return rows.map((row) => ({
    ...row,
    date: normalizeDateValue(row.date),
  }));
}

export async function processGscFreshnessProbe(
  job: GscFreshnessProbeJob,
  dependencies: GscFreshnessProbeDependencies = {},
) {
  const { projectGscPropertyId, projectId } = job.data;
  const triggeredBy = job.data.triggeredBy ?? "gsc-freshness-probe";
  const now = dependencies.now ?? (() => new Date());
  const { startDate, endDate } = freshnessWindow(now());
  const loadProperty = dependencies.loadProperty ?? defaultLoadProperty;
  const queryRemoteDailyRows =
    dependencies.queryRemoteDailyRows ?? defaultQueryRemoteDailyRows;
  const loadLocalDailyRows =
    dependencies.loadLocalDailyRows ?? defaultLoadLocalDailyRows;
  const taskQueues = dependencies.queues ?? (await getDefaultQueues());
  const notifyAuthExpired =
    dependencies.notifyAuthExpired ?? notifyGscAuthExpired;

  log.debug(
    { projectGscPropertyId, startDate, endDate },
    "probing GSC freshness",
  );

  const property = await loadProperty(projectGscPropertyId);
  if (!property) {
    throw new Error(`Property ${projectGscPropertyId} not found`);
  }
  if (!property.gscConnection) {
    throw new Error(`No GSC connection for property ${projectGscPropertyId}`);
  }
  if (property.gscConnection.reauthRequiredAt) {
    log.info(
      { projectGscPropertyId },
      "skipped freshness probe because GSC connection requires reauthorization",
    );
    return {
      status: "skipped",
      reason: "reauth_required",
      latestRemoteDate: null,
      checkedDates: 0,
      queued: 0,
    };
  }

  let remoteRows: DailyMetricRow[];
  let localRows: DailyMetricRow[];
  try {
    [remoteRows, localRows] = await Promise.all([
      queryRemoteDailyRows(property, startDate, endDate),
      loadLocalDailyRows(projectGscPropertyId, startDate, endDate),
    ]);
  } catch (error) {
    if (isGscReauthorizationRequiredError(error)) {
      await notifyAuthExpired({
        projectId,
        projectGscPropertyId,
        trigger: "gsc-freshness-probe",
      });

      // Dead-letter rather than retry. Expired credentials cannot be resolved
      // by trying again — only the user reconnecting the account fixes it — so
      // rethrowing the raw error had BullMQ retry a job that was guaranteed to
      // fail identically every time, on a three-hourly cron, until someone
      // noticed. gsc-incremental already converts this same condition to an
      // UnrecoverableError; the probe was the outlier.
      throw new UnrecoverableError(
        error instanceof Error ? error.message : String(error),
      );
    }
    throw error;
  }
  const change = detectDailyFreshnessChange({ remoteRows, localRows });
  const latestRemoteDate =
    remoteRows
      .map((row) => normalizeDateValue(row.date))
      .sort()
      .at(-1) ?? null;

  if (!change) {
    log.debug(
      { projectGscPropertyId },
      "no new or changed daily data; nothing queued",
    );
    return {
      status: "skipped",
      reason:
        remoteRows.length === 0
          ? "no_remote_daily_data"
          : "no_new_or_changed_daily_data",
      latestRemoteDate,
      checkedDates: remoteRows.length,
      queued: 0,
    };
  }

  const jobId = `gsc-incremental-probe-${projectGscPropertyId}-${change.latestRemoteDate}-${Date.now()}`;
  await taskQueues.gscIncremental.add(
    jobId,
    {
      projectGscPropertyId,
      projectId,
      triggeredBy,
    },
    // Deliberate override. Retry/retention come from the gsc-incremental
    // queue's defaultJobOptions; `priority` is ordering, kept from the
    // original call site.
    { priority: 5 },
  );

  log.info(
    { projectGscPropertyId, reason: change.reason },
    "queued an incremental GSC sync",
  );

  return {
    status: "queued",
    reason: change.reason,
    latestRemoteDate: change.latestRemoteDate,
    changedDates: change.changedDates,
    checkedDates: remoteRows.length,
    queued: 1,
  };
}
