import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import { unansweredStampCutoff } from "#server/services/serp/follow-up";
import {
  importSerpResult,
  importVolumeResult,
} from "#server/services/serp/import";
import {
  closedMeasurementDay,
  fillMissingMeasurements,
  recordAbandonedTasks,
} from "#server/services/serp/measurement";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";
import { getRedis } from "#server/infra/redis";
import { captureError } from "#server/infra/sentry";
import { DataForSeoSerpProvider } from "#server/workers/lib/serp/dataforseo";
import { componentLogger } from "#server/infra/logger";
import {
  importSerpPreviewTaskById,
  listOwnPreviewTaskIds,
  sweepSerpPreviews,
} from "#server/services/research/serp-preview";
import {
  SERP_PREVIEW_SWEEP_LIMIT,
  isSerpPreviewTag,
} from "~~/shared/utils/serp-preview";
import { isRankheldSerpTag } from "~~/shared/utils/serp-task-tag";

const log = componentLogger("serpReconcile");

const STALE_THRESHOLD_MS = 30 * 60 * 1000;
// Upper bound on how long a stale row is retried. Without this, a row that
// never gets retrievedAt (task purged from DataForSEO's own retention, an
// unparseable tag, or a persistent per-task error) becomes a permanent
// zombie: re-task_get'd every 30-minute cycle forever, wasting API calls and
// logging failures indefinitely as zombies accumulate over weeks/months.
// 3 days is comfortably inside DataForSEO's own retention window and well
// past any realistic delay for a Standard-queue task (typically <2h).
const GIVE_UP_THRESHOLD_MS = 3 * 24 * 60 * 60 * 1000;
const FILL_MISSING_TTL_SECONDS = 36 * 60 * 60;

export type FillMissingGateStore = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string, ttlSeconds: number) => Promise<unknown>;
};

export type FillMissingGateOptions = {
  now?: Date;
  store?: FillMissingGateStore;
  fill?: typeof fillMissingMeasurements;
  /** Bypass the once-per-closed-day Redis gate (for tests or forced runs). */
  force?: boolean;
};

const defaultFillMissingGateStore: FillMissingGateStore = {
  get: (key) => getRedis().get(key),
  set: (key, value, ttlSeconds) => getRedis().set(key, value, "EX", ttlSeconds),
};

export function fillMissingRedisKey(now: Date = new Date()): string {
  return `serp:fill-missing:${closedMeasurementDay(now)}`;
}

/**
 * Runs `fillMissingMeasurements` at most once per closed UTC day (the
 * `closedUpTo` boundary moves once every 24h at `WINDOW_GRACE_HOURS` UTC).
 * Falls through cleanly if Redis is unavailable so a cache outage never
 * suppresses missing-measurement recording.
 */
export async function fillMissingMeasurementsOncePerDay(
  options: FillMissingGateOptions = {},
): Promise<{ skipped: boolean; inserted: number; dates: string[] }> {
  const now = options.now ?? new Date();
  const store = options.store ?? defaultFillMissingGateStore;
  const fill = options.fill ?? fillMissingMeasurements;
  const key = fillMissingRedisKey(now);

  if (!options.force) {
    try {
      const existing = await store.get(key);
      if (existing !== null) {
        return { skipped: true, inserted: 0, dates: [] };
      }
    } catch (error) {
      log.warn(
        { err: error, key },
        "Redis unavailable for fill-missing gate; running anyway",
      );
    }
  }

  const result = await fill(now);

  if (!options.force) {
    try {
      await store.set(key, "1", FILL_MISSING_TTL_SECONDS);
    } catch (error) {
      log.warn(
        { err: error, key },
        "failed to record fill-missing gate in Redis",
      );
    }
  }

  return { skipped: false, ...result };
}

async function logFailure(
  taskName: string,
  providerTaskId: string,
  error: unknown,
): Promise<void> {
  captureError(error, {
    tags: { queue: "serp-reconcile", taskName, providerTaskId },
  });
  log.error({ err: error, taskName, providerTaskId }, "reconcile task failed");
  await recordWorkerTaskEvent({
    source: "queue",
    eventType: "failed",
    taskName,
    status: "failure",
    errorMessage: error instanceof Error ? error.message : String(error),
  });
}

export type SerpReconcileResult = {
  tasksReadySerp: number;
  tasksReadyVolume: number;
  staleDirect: number;
  abandoned: number;
  failures: number;
  /** Ready SERP tasks Rankheld did not post; never fetched. */
  foreignSkipped: number;
  /** Ready result page preview tasks of this instance, imported through the preview path. */
  previewImported: number;
  /** Preview reads posted for over 30 minutes, fetched by id. */
  previewStale: number;
  /** Preview reads given up on after 6 hours. */
  previewAbandoned: number;
  /** Placeholder `failed` rows written for units whose run never happened. */
  missingFilled: number;
  /**
   * Units whose post got no answer on an earlier day and never produced a result: the
   * stamp that kept them out of the daily run is cleared so they are measured
   * again. A result that arrived is never posted a second time.
   */
  stampsCleared: number;
};

/**
 * Fallback import for tasks DataForSEO completed but never successfully
 * postbacked. Moved verbatim (Sub-project 5, workers-onto-service-layer)
 * from server/workers/processors/serp-reconcile.ts's `processSerpReconcile`
 * — the adapter now just calls this and returns its result. Sweep 1
 * (tasks_ready) covers SERP + volume via DataForSEO's own
 * completed-but-unretrieved registry. Sweep 2 (stale serp_task_log rows)
 * catches a SERP task that expired off tasks_ready before sweep 1 polled it.
 * Both sweeps import through the same helpers the postback handler uses, so
 * a task reconciled here is indistinguishable from one delivered by
 * postback.
 *
 * SERP tasks_ready covers the whole provider account. Sweep 1a fetches only
 * tasks with a Rankheld-form tag or a serp_task_log row; fetching another
 * tool's task would retrieve it away from its owner.
 */
export type ReconcileSerpTasksOptions = {
  now?: Date;
  fillMissingGate?: FillMissingGateOptions;
};

export async function reconcileSerpTasks(
  options?: ReconcileSerpTasksOptions,
): Promise<SerpReconcileResult> {
  const provider = new DataForSeoSerpProvider();
  let tasksReadySerp = 0;
  let tasksReadyVolume = 0;
  let staleDirect = 0;
  let failures = 0;
  let foreignSkipped = 0;
  let previewImported = 0;
  const readyPreviewTaskIds: string[] = [];

  // Sweep 1a — SERP tasks_ready
  const readySerp = await provider.fetchReadySerpTasks();
  // Outside the per-task try: without this answer the job must fail.
  const previewTasks = readySerp.filter((task) => isSerpPreviewTag(task.tag));
  // Preview tasks of this instance: their id is a posted read. A preview tag
  // without such a row belongs to another instance on the same account and
  // stays unfetched.
  const ownPreviewIds = await listOwnPreviewTaskIds(previewTasks);
  const loggedTaskIds = await serpTaskLogRepo.listExistingProviderTaskIds(
    readySerp
      .filter(
        (task) => !isRankheldSerpTag(task.tag) && !isSerpPreviewTag(task.tag),
      )
      .map((task) => task.id),
  );
  for (const task of readySerp) {
    if (isSerpPreviewTag(task.tag)) {
      if (!ownPreviewIds.has(task.id)) {
        foreignSkipped += 1;
        continue;
      }
      // Imported in the preview sweep at the end, so they never hold up rank tracking.
      readyPreviewTaskIds.push(task.id);
      continue;
    }
    if (!isRankheldSerpTag(task.tag) && !loggedTaskIds.has(task.id)) {
      foreignSkipped += 1;
      continue;
    }
    try {
      const payload = await provider.fetchSerpTaskResult(task.id);
      const result = await importSerpResult(payload, JSON.stringify(payload));
      if (result.ok) tasksReadySerp += 1;
    } catch (error) {
      failures += 1;
      await logFailure("serp-reconcile-tasks-ready", task.id, error);
    }
  }

  // Sweep 1b — volume tasks_ready
  const readyVolume = await provider.fetchReadyVolumeTasks();
  for (const task of readyVolume) {
    try {
      const payload = await provider.fetchVolumeTaskResult(task.id);
      await importVolumeResult(payload);
      tasksReadyVolume += 1;
    } catch (error) {
      failures += 1;
      await logFailure("serp-reconcile-tasks-ready-volume", task.id, error);
    }
  }

  // Sweep 2 — stale serp_task_log rows (SERP only; see spec for why volume
  // doesn't get this secondary sweep)
  const staleCutoff = new Date(Date.now() - STALE_THRESHOLD_MS);
  const giveUpCutoff = new Date(Date.now() - GIVE_UP_THRESHOLD_MS);
  const staleRows = await serpTaskLogRepo.findStaleOpenRows(
    staleCutoff,
    giveUpCutoff,
  );

  for (const row of staleRows) {
    try {
      const payload = await provider.fetchSerpTaskResult(row.providerTaskId);
      const result = await importSerpResult(payload, JSON.stringify(payload));
      if (result.ok) staleDirect += 1;
    } catch (error) {
      failures += 1;
      await logFailure("serp-reconcile-stale", row.providerTaskId, error);
    }
  }

  // Sweep 3 — give up on rows past the retry window. Sweep 2's gt(giveUpCutoff)
  // bound silently drops these; without a terminal marker nothing records that
  // a keyword's task never delivered a result. Mark them abandoned (removes
  // them from the open index and future sweeps) and emit one aggregate alert
  // so the drop is visible instead of silent.
  const abandonedRows = await serpTaskLogRepo.abandonPastGiveUp(giveUpCutoff);

  const abandoned = abandonedRows.length;
  if (abandoned > 0) {
    await recordAbandonedTasks(abandonedRows);
    await recordWorkerTaskEvent({
      source: "queue",
      eventType: "failed",
      taskName: "serp-reconcile-give-up",
      status: "failure",
      errorMessage: `${abandoned} SERP task(s) abandoned after ${
        GIVE_UP_THRESHOLD_MS / (24 * 60 * 60 * 1000)
      }d without a result`,
      summary: {
        abandonedCount: abandoned,
        sampleTaskIds: abandonedRows
          .slice(0, 20)
          .map((row) => row.providerTaskId),
      },
    });
  }

  // Sweep 4 — "measurement did not happen". Runs after the import sweeps so a
  // result that was merely late has already landed and is never overwritten.
  // Gated to once per closed UTC day so the 30-minute reconcile cron issues 3
  // lookback queries/day instead of 48 × 3 = 144.
  let missingFilled = 0;
  try {
    missingFilled = (
      await fillMissingMeasurementsOncePerDay({
        now: options?.now,
        ...options?.fillMissingGate,
      })
    ).inserted;
  } catch (error) {
    failures += 1;
    await logFailure("serp-reconcile-fill-missing", "n/a", error);
  }

  // Sweep 5 — units whose post got no answer (timeout, lost connection) were
  // stamped so the run would not post them twice. When their result has not
  // turned up by the next day (`unansweredStampCutoff`), the provider never got
  // them: free them before that day's run. After the import sweeps, so a late
  // result has already landed.
  let stampsCleared = 0;
  try {
    stampsCleared = (
      await serpKeywordRepo.clearUnansweredStamps(
        unansweredStampCutoff(new Date()),
      )
    ).length;
  } catch (error) {
    failures += 1;
    await logFailure("serp-reconcile-clear-stamps", "n/a", error);
  }

  // Sweep 6 — result page previews, last and capped per run: they are a side
  // job and must not delay rank tracking. Reads posted over 30 minutes ago are
  // fetched by id, reads still open after 6 hours are abandoned, slow previews
  // close. Apart from the measurement sweeps: no serp_task_log row, no
  // abandonment record, no alert.
  let previewStale = 0;
  let previewAbandoned = 0;
  for (const taskId of readyPreviewTaskIds.slice(0, SERP_PREVIEW_SWEEP_LIMIT)) {
    try {
      const outcome = await importSerpPreviewTaskById(taskId);
      if (outcome.ok) previewImported += 1;
    } catch (error) {
      failures += 1;
      await logFailure("serp-reconcile-preview", taskId, error);
    }
  }
  try {
    const sweep = await sweepSerpPreviews(new Date(), (taskId, error) =>
      logFailure("serp-reconcile-preview-stale", taskId, error),
    );
    previewStale = sweep.stale;
    previewAbandoned = sweep.abandoned;
    failures += sweep.failures;
  } catch (error) {
    failures += 1;
    await logFailure("serp-reconcile-preview-sweep", "n/a", error);
  }

  return {
    tasksReadySerp,
    tasksReadyVolume,
    staleDirect,
    abandoned,
    failures,
    foreignSkipped,
    previewImported,
    previewStale,
    previewAbandoned,
    missingFilled,
    stampsCleared,
  };
}
