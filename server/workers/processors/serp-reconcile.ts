import { and, gt, isNull, lt, lte } from "drizzle-orm";

import { db } from "#server/db";
import { serpTaskLog } from "#server/db/schema.postgres";
import { importSerpResult, importVolumeResult } from "#server/utils/serp-import";
import { recordWorkerTaskEvent } from "#server/utils/worker-task-audit";
import { DataForSeoSerpProvider } from "../lib/serp/dataforseo";

const STALE_THRESHOLD_MS = 30 * 60 * 1000;
// Upper bound on how long a stale row is retried. Without this, a row that
// never gets retrievedAt (task purged from DataForSEO's own retention, an
// unparseable tag, or a persistent per-task error) becomes a permanent
// zombie: re-task_get'd every 30-minute cycle forever, wasting API calls and
// logging failures indefinitely as zombies accumulate over weeks/months.
// 3 days is comfortably inside DataForSEO's own retention window and well
// past any realistic delay for a Standard-queue task (typically <2h).
const GIVE_UP_THRESHOLD_MS = 3 * 24 * 60 * 60 * 1000;

type SerpReconcileJob = {
  data?: { triggeredBy?: string };
};

async function logFailure(
  taskName: string,
  providerTaskId: string,
  error: unknown,
): Promise<void> {
  console.error(`[serp-reconcile] ${taskName} failed for ${providerTaskId}:`, error);
  await recordWorkerTaskEvent({
    source: "queue",
    eventType: "failed",
    taskName,
    status: "failure",
    errorMessage: error instanceof Error ? error.message : String(error),
  });
}

/**
 * Fallback import for tasks DataForSEO completed but never successfully
 * postbacked. Sweep 1 (tasks_ready) covers SERP + volume via DataForSEO's own
 * completed-but-unretrieved registry. Sweep 2 (stale serp_task_log rows)
 * catches a SERP task that expired off tasks_ready before sweep 1 polled it.
 * Both sweeps import through the same helpers the postback handler uses, so
 * a task reconciled here is indistinguishable from one delivered by postback.
 */
export async function processSerpReconcile(_job: SerpReconcileJob) {
  const provider = new DataForSeoSerpProvider();
  let tasksReadySerp = 0;
  let tasksReadyVolume = 0;
  let staleDirect = 0;
  let abandoned = 0;
  let failures = 0;

  // Sweep 1a — SERP tasks_ready
  const readySerp = await provider.fetchReadySerpTasks();
  for (const task of readySerp) {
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
  const staleRows = await db
    .select({ providerTaskId: serpTaskLog.providerTaskId })
    .from(serpTaskLog)
    .where(
      and(
        isNull(serpTaskLog.retrievedAt),
        isNull(serpTaskLog.abandonedAt),
        lt(serpTaskLog.enqueuedAt, staleCutoff),
        gt(serpTaskLog.enqueuedAt, giveUpCutoff),
      ),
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
  const abandonedRows = await db
    .update(serpTaskLog)
    .set({ abandonedAt: new Date() })
    .where(
      and(
        isNull(serpTaskLog.retrievedAt),
        isNull(serpTaskLog.abandonedAt),
        lte(serpTaskLog.enqueuedAt, giveUpCutoff),
      ),
    )
    .returning({ providerTaskId: serpTaskLog.providerTaskId });

  abandoned = abandonedRows.length;
  if (abandoned > 0) {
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

  return { tasksReadySerp, tasksReadyVolume, staleDirect, abandoned, failures };
}
