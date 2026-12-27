import { getRedis } from "#server/infra/redis";
import * as workerTaskEventRepo from "#server/repositories/worker-task-event.repo";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("workerTaskAudit");

/**
 * Split out of server/utils/worker-task-audit.ts (spec 5.1): the insert moved
 * to server/repositories/worker-task-event.repo.ts, everything else is
 * unchanged.
 *
 * The `AuditDependencies` parameter that used to let a caller inject a fake
 * `db`/`table` is gone with it. It existed for one unit test and for nothing
 * else — production never passed it — and a repository seam is the thing it
 * was approximating, so the test now mocks the repository module instead of
 * threading a hand-rolled query-builder shape through the production
 * signature.
 */

export const WORKER_TASK_EVENTS_CHANNEL = "admin:worker-task-events";

export type WorkerTaskEventSource =
  "cron" | "queue" | "admin" | "api" | "worker";
export type WorkerTaskEventType =
  "scheduled" | "queued" | "started" | "completed" | "failed";
export const WORKER_TASK_EVENT_STATUSES = [
  "pending",
  "running",
  "success",
  "failure",
] as const;

export type WorkerTaskEventStatus =
  (typeof WORKER_TASK_EVENT_STATUSES)[number];

const VALID_STATUS_SET: ReadonlySet<string> = new Set(
  WORKER_TASK_EVENT_STATUSES,
);

export function isValidWorkerTaskEventStatus(
  status: string,
): status is WorkerTaskEventStatus {
  return VALID_STATUS_SET.has(status);
}

export type WorkerTaskAuditEvent = {
  source: WorkerTaskEventSource;
  eventType: WorkerTaskEventType;
  taskName: string;
  queueName?: string | null;
  jobId?: string | null;
  cronExpression?: string | null;
  triggeredBy?: string | null;
  projectId?: number | null;
  projectGscPropertyId?: number | null;
  pageId?: number | null;
  status?: WorkerTaskEventStatus | null;
  durationMs?: number | null;
  attempts?: number | null;
  summary?: unknown;
  errorMessage?: string | null;
};

function normalizeAuditEvent(event: WorkerTaskAuditEvent) {
  const status = event.status ?? "pending";
  if (!isValidWorkerTaskEventStatus(status)) {
    throw new RangeError(
      `Invalid worker task event status "${String(status)}". Expected one of: ${WORKER_TASK_EVENT_STATUSES.join(", ")}`,
    );
  }

  return {
    source: event.source,
    eventType: event.eventType,
    taskName: event.taskName,
    queueName: event.queueName ?? null,
    jobId: event.jobId ?? null,
    cronExpression: event.cronExpression ?? null,
    triggeredBy: event.triggeredBy ?? null,
    projectId: event.projectId ?? null,
    projectGscPropertyId: event.projectGscPropertyId ?? null,
    pageId: event.pageId ?? null,
    status,
    durationMs: event.durationMs ?? null,
    attempts: event.attempts ?? null,
    summary: event.summary ?? null,
    errorMessage: event.errorMessage ?? null,
  };
}

async function publishWorkerTaskEvent(
  event: ReturnType<typeof normalizeAuditEvent>,
) {
  try {
    await getRedis().publish(WORKER_TASK_EVENTS_CHANNEL, JSON.stringify(event));
  } catch (error) {
    log.error({ err: error }, "failed to publish a worker task audit event");
  }
}

/**
 * Returns `false` rather than throwing when the write fails. That is
 * deliberate and load-bearing: this is called from the wrapper around every
 * worker job, and an audit row that cannot be written must not fail the job
 * it describes — the alternative is that a full disk turns into a
 * queue-wide outage.
 */
export async function recordWorkerTaskEvent(event: WorkerTaskAuditEvent) {
  const auditEvent = normalizeAuditEvent(event);

  try {
    await workerTaskEventRepo.insertEvent(auditEvent);
    await publishWorkerTaskEvent(auditEvent);
    return true;
  } catch (error) {
    log.error({ err: error }, "failed to persist a worker task audit event");
    return false;
  }
}
