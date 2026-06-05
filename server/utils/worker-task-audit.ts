import { db, schema } from "~~/server/db";
import { Redis } from "ioredis";

export const WORKER_TASK_EVENTS_CHANNEL = "admin:worker-task-events";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

export type WorkerTaskEventSource =
  | "cron"
  | "queue"
  | "admin"
  | "api"
  | "worker";
export type WorkerTaskEventType =
  | "scheduled"
  | "queued"
  | "started"
  | "completed"
  | "failed";
export type WorkerTaskEventStatus =
  | "pending"
  | "running"
  | "success"
  | "failure";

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

type AuditDependencies = {
  db?: {
    insert: (table: unknown) => {
      values: (value: Record<string, unknown>) => {
        execute: () => Promise<unknown>;
      };
    };
  };
  table?: unknown;
};

function normalizeAuditEvent(event: WorkerTaskAuditEvent) {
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
    status: event.status ?? "pending",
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
    await redis.publish(WORKER_TASK_EVENTS_CHANNEL, JSON.stringify(event));
  } catch (error) {
    console.error("[WorkerTaskAudit] Failed to publish audit event:", error);
  }
}

export async function recordWorkerTaskEvent(
  event: WorkerTaskAuditEvent,
  dependencies: AuditDependencies = {},
) {
  const auditDb = (dependencies.db ?? db) as AuditDependencies["db"];
  const auditTable = dependencies.table ?? schema.workerTaskEvents;
  const auditEvent = normalizeAuditEvent(event);

  try {
    await auditDb?.insert(auditTable).values(auditEvent).execute();
    await publishWorkerTaskEvent(auditEvent);
    return true;
  } catch (error) {
    console.error("[WorkerTaskAudit] Failed to persist audit event:", error);
    return false;
  }
}
