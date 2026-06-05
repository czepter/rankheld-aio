import { Cron } from "croner";

import { db } from "~~/server/db";
import { queues } from "#server/workers/queues";
import { recordWorkerTaskEvent } from "~~/server/utils/worker-task-audit";

const jobOptions = {
  attempts: 2,
  backoff: { type: "exponential", delay: 5000 },
  removeOnComplete: true,
} as const;

export const workerTaskScheduleDefinitions = [
  {
    id: "daily-page-discovery",
    label: "Daily page discovery",
    taskName: "daily-page-discovery",
    cronExpression: "0 2 * * *",
  },
  {
    id: "weekly-rendering-detection",
    label: "Weekly rendering detection",
    taskName: "weekly-rendering-detection",
    cronExpression: "0 3 * * 0",
  },
  {
    id: "monthly-cloud-cwv",
    label: "Monthly Cloud CWV",
    taskName: "monthly-cloud-cwv",
    cronExpression: "0 3 1 * *",
  },
  {
    id: "monthly-t2-derivation",
    label: "Monthly T2 derivation",
    taskName: "monthly-t2-derivation",
    cronExpression: "0 0 1 * *",
  },
] as const;

export type WorkerTaskScheduleId =
  (typeof workerTaskScheduleDefinitions)[number]["id"];

type TriggerDependencies = {
  db?: WorkerTaskScheduleDb;
  queues?: typeof queues;
  recordAuditEvent?: typeof recordWorkerTaskEvent;
  now?: () => number;
};

type WorkerTaskScheduleDb = {
  query: {
    projectGscProperties: {
      findMany: (args?: unknown) => Promise<
        Array<{
          id: number;
          gscConnection: unknown | null;
        }>
      >;
    };
    projects: {
      findMany: () => Promise<Array<{ id: number }>>;
    };
  };
};

function nextRunIso(cronExpression: string, from: Date) {
  const cron = new Cron(cronExpression, { paused: true });
  return cron.nextRun(from)?.toISOString() ?? null;
}

export function listWorkerTaskSchedules(from: Date = new Date()) {
  return workerTaskScheduleDefinitions.map((schedule) => ({
    ...schedule,
    nextRunAt: nextRunIso(schedule.cronExpression, from),
  }));
}

function findSchedule(id: string) {
  return workerTaskScheduleDefinitions.find((schedule) => schedule.id === id);
}

async function recordRequiredAuditEvent(
  recordAuditEvent: typeof recordWorkerTaskEvent,
  event: Parameters<typeof recordWorkerTaskEvent>[0],
) {
  const persisted = await recordAuditEvent(event);
  if (!persisted) {
    throw new Error("Worker task audit event could not be persisted");
  }
}

export async function triggerWorkerTaskSchedule(
  scheduleId: string,
  dependencies: TriggerDependencies = {},
) {
  const schedule = findSchedule(scheduleId);
  if (!schedule) {
    throw createError({
      statusCode: 404,
      statusMessage: "Unknown worker task schedule",
    });
  }

  const database = (dependencies.db ?? db) as WorkerTaskScheduleDb;
  const taskQueues = dependencies.queues ?? queues;
  const recordAuditEvent =
    dependencies.recordAuditEvent ?? recordWorkerTaskEvent;
  const now = dependencies.now ?? Date.now;
  const triggeredBy = "admin-manual";

  await recordRequiredAuditEvent(recordAuditEvent, {
    source: "admin",
    eventType: "scheduled",
    taskName: schedule.taskName,
    cronExpression: schedule.cronExpression,
    triggeredBy,
    status: "running",
  });

  let queued = 0;
  let skipped = 0;

  try {
    if (schedule.id === "daily-page-discovery") {
      const properties = await database.query.projectGscProperties.findMany({
        with: { gscConnection: true },
      });

      for (const property of properties) {
        if (!property.gscConnection) {
          skipped++;
          continue;
        }

        const jobId = `page-discovery-manual-${property.id}-${now()}`;
        await taskQueues.pageDiscovery.add(
          jobId,
          {
            projectGscPropertyId: property.id,
            discoverySources: ["gsc", "sitemap"],
            triggeredBy,
          },
          jobOptions,
        );
        queued++;
        await recordRequiredAuditEvent(recordAuditEvent, {
          source: "admin",
          eventType: "queued",
          taskName: "page-discovery",
          queueName: "page-discovery",
          jobId,
          cronExpression: schedule.cronExpression,
          triggeredBy,
          projectGscPropertyId: property.id,
          status: "pending",
        });
      }
    } else {
      const projects = await database.query.projects.findMany();
      const queueConfig =
        schedule.id === "weekly-rendering-detection"
          ? {
              queue: taskQueues.renderingDetect,
              queueName: "rendering-detect",
              jobPrefix: "rendering-detect-manual",
            }
          : schedule.id === "monthly-cloud-cwv"
            ? {
                queue: taskQueues.cwvScheduled,
                queueName: "cwv-scheduled",
                jobPrefix: "cwv-scheduled-manual",
              }
            : {
                queue: taskQueues.t2Derive,
                queueName: "t2-derive",
                jobPrefix: "t2-derive-manual",
              };

      for (const project of projects) {
        const jobId = `${queueConfig.jobPrefix}-${project.id}-${now()}`;
        await queueConfig.queue.add(
          jobId,
          { projectId: project.id, triggeredBy },
          jobOptions,
        );
        queued++;
        await recordRequiredAuditEvent(recordAuditEvent, {
          source: "admin",
          eventType: "queued",
          taskName: queueConfig.queueName,
          queueName: queueConfig.queueName,
          jobId,
          cronExpression: schedule.cronExpression,
          triggeredBy,
          projectId: project.id,
          status: "pending",
        });
      }
    }

    await recordRequiredAuditEvent(recordAuditEvent, {
      source: "admin",
      eventType: "completed",
      taskName: schedule.taskName,
      cronExpression: schedule.cronExpression,
      triggeredBy,
      status: "success",
      summary: { queued, skipped },
    });

    return { scheduleId: schedule.id, queued, skipped };
  } catch (error) {
    await recordAuditEvent({
      source: "admin",
      eventType: "failed",
      taskName: schedule.taskName,
      cronExpression: schedule.cronExpression,
      triggeredBy,
      status: "failure",
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
