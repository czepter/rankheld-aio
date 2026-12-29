import { gateOfSource } from "#server/services/analytics/gate";
import { Cron } from "croner";

import * as workerTaskEventRepo from "#server/repositories/worker-task-event.repo";
import { gscSiteHealthJobId } from "#server/services/gsc/site-health-job";
import {
  listAllProjects,
  listBingSitesForSync,
  listGaPropertiesForSync,
  listGscPropertiesWithConnection,
} from "#server/services/scheduling/fanout";

type QueueAddOnly = {
  add: (name: string, data: unknown, options?: unknown) => Promise<unknown>;
};

type RecordWorkerTaskEvent =
  typeof import("#server/services/observability/worker-task-audit").recordWorkerTaskEvent;

type WorkerQueues = {
  gscFreshnessProbe: QueueAddOnly;
  gscIncremental: QueueAddOnly;
  gscSiteHealth: QueueAddOnly;
  pageDiscovery: QueueAddOnly;
  renderingDetect: QueueAddOnly;
  cwvScheduled: QueueAddOnly;
  t2Derive: QueueAddOnly;
  serpEnqueue: QueueAddOnly;
  serpCatchUp: QueueAddOnly;
  dataforseoLocationsSync: QueueAddOnly;
  serpVolume: QueueAddOnly;
  onpageRollup: QueueAddOnly;
  rankingSummary: QueueAddOnly;
  rankingAlerts: QueueAddOnly;
  recommendations: QueueAddOnly;
  maintenance: QueueAddOnly;
  searchOpportunities: QueueAddOnly;
  gaIncremental: QueueAddOnly;
  bingSync: QueueAddOnly;
  backlinkArchive: QueueAddOnly;
  domainWatch: QueueAddOnly;
  aiVisibilityRun: QueueAddOnly;
};

export const workerTaskScheduleDefinitions = [
  {
    id: "daily-page-discovery",
    label: "Daily page discovery",
    taskName: "daily-page-discovery",
    cronExpression: "0 2 * * *",
  },
  {
    id: "gsc-freshness-probe",
    label: "GSC freshness probe",
    taskName: "gsc-freshness-probe",
    cronExpression: "0 */3 * * *",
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
  {
    id: "daily-serp-tracking",
    label: "Daily SERP tracking",
    taskName: "daily-serp-tracking",
    cronExpression: "0 4 * * *",
  },
  // Same-day catch-up of the daily run (RANKH-161); the expression is
  // SERP_CATCH_UP_CRON in server/services/serp/catch-up.ts.
  {
    id: "serp-catch-up",
    label: "SERP same-day catch-up",
    taskName: "serp-catch-up",
    cronExpression: "30 5-20 * * *",
  },
  {
    id: "monthly-dataforseo-locations-sync",
    label: "Monthly DataForSEO locations/languages sync",
    taskName: "monthly-dataforseo-locations-sync",
    cronExpression: "0 5 1 * *",
  },
  {
    id: "daily-ranking-alerts",
    label: "Daily ranking alerts",
    taskName: "daily-ranking-alerts",
    cronExpression: "15 6 * * *",
  },
  {
    id: "daily-recommendations",
    label: "Daily recommendations",
    taskName: "daily-recommendations",
    cronExpression: "40 6 * * *",
  },
  {
    id: "weekly-ranking-summary",
    label: "Weekly ranking summary",
    taskName: "weekly-ranking-summary",
    cronExpression: "0 7 * * 1",
  },
  {
    id: "daily-search-volume",
    label: "Daily search volume",
    taskName: "daily-search-volume",
    cronExpression: "0 6 * * *",
  },
  // Registered here as well as in cron-scheduler.ts: this list is what the
  // admin surface lists and triggers, and a job missing from it has no
  // last-run status and no manual re-run — which is how the OnPage board sat
  // at "Noch kein Rollup" with no way to see whether the job had ever fired.
  {
    id: "daily-onpage-rollup",
    label: "Daily OnPage rollup",
    taskName: "daily-onpage-rollup",
    cronExpression: "30 5 * * *",
  },
  // After page discovery (02:00), so new pages are inspected on their first day.
  {
    id: "gsc-site-health",
    label: "Search Console site health",
    taskName: "gsc-site-health",
    cronExpression: "30 3 * * *",
  },
  {
    id: "daily-maintenance",
    label: "Daily provider cache and ledger maintenance",
    taskName: "daily-maintenance",
    cronExpression: "30 3 * * *",
  },
  // Analytics (RANKH-65) and the ranking that reads it (RANKH-66, 06:50, after
  // the sync at 04:30).
  {
    id: "ga-incremental",
    label: "Analytics sync",
    taskName: "ga-incremental",
    cronExpression: "30 4 * * *",
  },
  {
    id: "bing-sync",
    label: "Bing-Abgleich",
    taskName: "bing-sync",
    cronExpression: "15 4 * * *",
  },
  {
    id: "daily-search-opportunities",
    label: "Daily search opportunities",
    taskName: "daily-search-opportunities",
    cronExpression: "50 6 * * *",
  },
  {
    id: "daily-backlink-archive",
    label: "Daily backlink archive",
    taskName: "daily-backlink-archive",
    cronExpression: "30 4 * * *",
  },
  {
    id: "daily-domain-watch",
    label: "Daily domain watch",
    taskName: "daily-domain-watch",
    cronExpression: "0 5 * * *",
  },
  {
    id: "weekly-ai-visibility",
    label: "Weekly AI visibility",
    taskName: "weekly-ai-visibility",
    cronExpression: "30 2 * * 1",
  },
] as const;

export type WorkerTaskScheduleId =
  (typeof workerTaskScheduleDefinitions)[number]["id"];

export type WorkerTaskScheduleLastRunStatus =
  "success" | "partial" | "failure" | "running";

type WorkerTaskSchedule = ReturnType<typeof listWorkerTaskSchedules>[number];

export type WorkerTaskScheduleAuditEvent = {
  createdAt: Date | string | number | null;
  taskName: string;
  queueName: string | null;
  jobId?: string | null;
  eventType: string;
  status: string;
  cronExpression: string | null;
  triggeredBy: string | null;
  projectId?: number | null;
  projectGscPropertyId?: number | null;
  pageId?: number | null;
  durationMs: number | null;
  summary: unknown;
  errorMessage: string | null;
};

export type WorkerTaskScheduleLastRun = {
  status: WorkerTaskScheduleLastRunStatus;
  startedAt: string;
  finishedAt: string | null;
  eventType: string;
  triggeredBy: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  summary: {
    queued: number | null;
    skipped: number | null;
    succeeded: number;
    failed: number;
    running: number;
  };
};

const scheduleDirectQueueNames: Record<WorkerTaskScheduleId, string[]> = {
  "daily-page-discovery": ["page-discovery"],
  "gsc-freshness-probe": ["gsc-freshness-probe", "gsc-incremental"],
  "weekly-rendering-detection": ["rendering-detect"],
  "monthly-cloud-cwv": ["cwv-scheduled", "cwv-on-discovery"],
  "monthly-t2-derivation": ["t2-derive"],
  "daily-serp-tracking": ["serp-enqueue"],
  "serp-catch-up": ["serp-catch-up"],
  "monthly-dataforseo-locations-sync": ["dataforseo-locations-sync"],
  "daily-search-volume": ["serp-volume"],
  "daily-onpage-rollup": ["onpage-rollup"],
  "daily-ranking-alerts": ["ranking-alerts"],
  "gsc-site-health": ["gsc-site-health"],
  "daily-recommendations": ["recommendations"],
  "weekly-ranking-summary": ["ranking-summary"],
  "daily-maintenance": ["maintenance"],
  "ga-incremental": ["ga-incremental"],
  "bing-sync": ["bing-sync"],
  "daily-search-opportunities": ["search-opportunities"],
  "daily-backlink-archive": ["backlink-archive"],
  "daily-domain-watch": ["domain-watch"],
  "weekly-ai-visibility": ["ai-visibility-run"],
};

/**
 * The `db` dependency this used to accept — a hand-rolled
 * `{ query: { projectGscProperties: { findMany }, projects: { findMany } } }`
 * shape — is gone (spec 5.1). It was a second, private path to the same two
 * fan-out reads server/services/scheduling/fanout.ts already owns and
 * server/workers/lib/cron-scheduler.ts already uses, reimplementing part of
 * Drizzle's query API in a type so a test could stub it. Two seams for one
 * read is how they drift.
 *
 * The reads are now injectable as themselves, which is what the tests
 * actually needed, and which cannot drift from the production call because
 * it is the same function.
 */
type TriggerDependencies = {
  listProperties?: typeof listGscPropertiesWithConnection;
  listProjects?: typeof listAllProjects;
  listGaProperties?: typeof listGaPropertiesForSync;
  listBingSites?: typeof listBingSitesForSync;
  queues?: WorkerQueues;
  recordAuditEvent?: RecordWorkerTaskEvent;
  now?: () => number;
};

function nextRunIso(cronExpression: string, from: Date) {
  const cron = new Cron(cronExpression, { paused: true, timezone: "UTC" });
  return cron.nextRun(from)?.toISOString() ?? null;
}

export function listWorkerTaskSchedules(from: Date = new Date()) {
  return workerTaskScheduleDefinitions.map((schedule) => ({
    ...schedule,
    nextRunAt: nextRunIso(schedule.cronExpression, from),
  }));
}

function toEventTime(value: WorkerTaskScheduleAuditEvent["createdAt"]) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const time = new Date(value).getTime();
    return Number.isNaN(time) ? null : time;
  }

  return null;
}

function toEventIso(value: WorkerTaskScheduleAuditEvent["createdAt"]) {
  const time = toEventTime(value);
  return time === null ? null : new Date(time).toISOString();
}

function readSummaryNumber(summary: unknown, key: string) {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
    return null;
  }

  const value = (summary as Record<string, unknown>)[key];
  return typeof value === "number" ? value : null;
}

function hasSameRunIdentity(
  event: WorkerTaskScheduleAuditEvent,
  runEvent: WorkerTaskScheduleAuditEvent,
) {
  return (
    event.triggeredBy === runEvent.triggeredBy &&
    event.cronExpression === runEvent.cronExpression
  );
}

function childEventIdentity(
  event: WorkerTaskScheduleAuditEvent,
  queueName: string,
  fallback: number,
) {
  if (event.jobId) return `${queueName}:job:${event.jobId}`;
  if (typeof event.projectGscPropertyId === "number") {
    return `${queueName}:property:${event.projectGscPropertyId}`;
  }
  if (typeof event.projectId === "number") {
    return `${queueName}:project:${event.projectId}`;
  }
  if (typeof event.pageId === "number")
    return `${queueName}:page:${event.pageId}`;

  return `${queueName}:event:${fallback}`;
}

function deriveRunStatus(args: {
  runEvent: WorkerTaskScheduleAuditEvent;
  succeeded: number;
  failed: number;
  running: number;
  queued: number | null;
}) {
  if (
    args.runEvent.status === "failure" ||
    args.runEvent.eventType === "failed"
  ) {
    return "failure" satisfies WorkerTaskScheduleLastRunStatus;
  }

  if (args.failed > 0 && (args.succeeded > 0 || args.running > 0)) {
    return "partial" satisfies WorkerTaskScheduleLastRunStatus;
  }

  if (args.failed > 0) {
    return args.queued !== null && args.queued > args.failed
      ? ("partial" satisfies WorkerTaskScheduleLastRunStatus)
      : ("failure" satisfies WorkerTaskScheduleLastRunStatus);
  }

  if (args.running > 0 || args.runEvent.status === "running") {
    return "running" satisfies WorkerTaskScheduleLastRunStatus;
  }

  return "success" satisfies WorkerTaskScheduleLastRunStatus;
}

function deriveScheduleLastRun(
  schedule: WorkerTaskSchedule,
  events: WorkerTaskScheduleAuditEvent[],
): WorkerTaskScheduleLastRun | null {
  const sortedEvents = events
    .map((event) => ({ event, time: toEventTime(event.createdAt) }))
    .filter(
      (entry): entry is { event: WorkerTaskScheduleAuditEvent; time: number } =>
        entry.time !== null,
    )
    .sort((a, b) => b.time - a.time);

  const directQueueNames =
    scheduleDirectQueueNames[schedule.id as WorkerTaskScheduleId] ?? [];
  const scheduleEvents = sortedEvents.filter(
    ({ event }) =>
      event.queueName === null &&
      event.taskName === schedule.taskName &&
      ["scheduled", "completed", "failed"].includes(event.eventType),
  );
  const directWorkerEvents = sortedEvents.filter(({ event }) => {
    if (event.queueName === null) return false;
    const queueName = event.queueName ?? event.taskName;

    return directQueueNames.includes(queueName);
  });
  const runEntry = scheduleEvents[0] ?? directWorkerEvents[0];

  if (!runEntry) return null;

  const startEntry =
    scheduleEvents.find(
      ({ event, time }) =>
        event.eventType === "scheduled" &&
        time <= runEntry.time &&
        hasSameRunIdentity(event, runEntry.event),
    ) ?? runEntry;
  const nextStartEntry = [...scheduleEvents]
    .reverse()
    .find(
      ({ event, time }) =>
        event.eventType === "scheduled" &&
        time > startEntry.time &&
        hasSameRunIdentity(event, runEntry.event),
    );
  const latestChildEventsByIdentity = new Map<
    string,
    WorkerTaskScheduleAuditEvent
  >();
  const hasScheduleEventRun = scheduleEvents.length > 0;
  sortedEvents.forEach(({ event, time }, index) => {
    if (event.queueName === null) return;

    const queueName = event.queueName ?? event.taskName;
    const matchesDirectWorkerFallback =
      !hasScheduleEventRun &&
      directQueueNames.includes(queueName) &&
      event.triggeredBy === startEntry.event.triggeredBy;
    const matchesScheduleWindow =
      hasScheduleEventRun &&
      directQueueNames.includes(queueName) &&
      event.triggeredBy === startEntry.event.triggeredBy &&
      time >= startEntry.time &&
      (!nextStartEntry || time < nextStartEntry.time);

    if (matchesDirectWorkerFallback || matchesScheduleWindow) {
      const identity = childEventIdentity(event, queueName, index);
      if (!latestChildEventsByIdentity.has(identity)) {
        latestChildEventsByIdentity.set(identity, event);
      }
    }
  });
  const childEvents = Array.from(latestChildEventsByIdentity.values()).filter(
    (event) => {
      const queueName = event.queueName ?? event.taskName;

      return directQueueNames.includes(queueName);
    },
  );
  const succeeded = childEvents.filter(
    (event) => event.eventType === "completed" || event.status === "success",
  ).length;
  const failed = childEvents.filter(
    (event) => event.eventType === "failed" || event.status === "failure",
  ).length;
  const running = childEvents.filter(
    (event) =>
      event.status === "running" ||
      event.status === "pending" ||
      ["queued", "started"].includes(event.eventType),
  ).length;
  const queued = readSummaryNumber(runEntry.event.summary, "queued");
  const skipped = readSummaryNumber(runEntry.event.summary, "skipped");
  const startedAt = toEventIso(startEntry.event.createdAt);

  if (!startedAt) return null;

  return {
    status: deriveRunStatus({
      runEvent: hasScheduleEventRun
        ? runEntry.event
        : { ...runEntry.event, eventType: "completed", status: "success" },
      succeeded,
      failed,
      running,
      queued,
    }),
    startedAt,
    finishedAt:
      runEntry.event.eventType === "scheduled"
        ? null
        : toEventIso(runEntry.event.createdAt),
    eventType: runEntry.event.eventType,
    triggeredBy: runEntry.event.triggeredBy,
    durationMs: runEntry.event.durationMs,
    errorMessage: runEntry.event.errorMessage,
    summary: {
      queued,
      skipped,
      succeeded,
      failed,
      running,
    },
  };
}

export function attachLastRunsToWorkerTaskSchedules<
  TSchedule extends WorkerTaskSchedule,
>(schedules: TSchedule[], events: WorkerTaskScheduleAuditEvent[]) {
  return schedules.map((schedule) => ({
    ...schedule,
    lastRun: deriveScheduleLastRun(schedule, events),
  }));
}

export async function listWorkerTaskSchedulesWithLastRuns(
  from: Date = new Date(),
) {
  const schedules = listWorkerTaskSchedules(from);
  const events = await workerTaskEventRepo.listRecentForScheduleLastRuns();

  return attachLastRunsToWorkerTaskSchedules(schedules, events);
}

function findSchedule(id: string) {
  return workerTaskScheduleDefinitions.find((schedule) => schedule.id === id);
}

async function recordRequiredAuditEvent(
  recordAuditEvent: RecordWorkerTaskEvent,
  event: Parameters<RecordWorkerTaskEvent>[0],
) {
  const persisted = await recordAuditEvent(event);
  if (!persisted) {
    throw new Error("Worker task audit event could not be persisted");
  }
}

async function getDefaultQueues() {
  const { queues } = await import("#server/workers/queues");
  return queues;
}

async function getDefaultRecordAuditEvent() {
  const { recordWorkerTaskEvent } =
    await import("#server/services/observability/worker-task-audit");
  return recordWorkerTaskEvent;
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

  const listProperties =
    dependencies.listProperties ?? listGscPropertiesWithConnection;
  const listProjects = dependencies.listProjects ?? listAllProjects;
  const listGaProperties =
    dependencies.listGaProperties ?? listGaPropertiesForSync;
  const listBingSites = dependencies.listBingSites ?? listBingSitesForSync;
  const taskQueues = dependencies.queues ?? (await getDefaultQueues());
  const recordAuditEvent =
    dependencies.recordAuditEvent ?? (await getDefaultRecordAuditEvent());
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
      const properties = await listProperties();

      for (const property of properties) {
        if (!property.gscConnection) {
          skipped++;
          continue;
        }

        const jobId = `page-discovery-manual-${property.id}-${now()}`;
        await taskQueues.pageDiscovery.add(jobId, {
          projectGscPropertyId: property.id,
          discoverySources: ["gsc", "sitemap"],
          triggeredBy,
        });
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
    } else if (schedule.id === "gsc-freshness-probe") {
      const properties = await listProperties();

      for (const property of properties) {
        if (
          !property.gscConnection ||
          property.gscConnection.reauthRequiredAt
        ) {
          skipped++;
          continue;
        }

        const jobId = `gsc-freshness-probe-manual-${property.id}-${now()}`;
        await taskQueues.gscFreshnessProbe.add(
          jobId,
          {
            projectGscPropertyId: property.id,
            projectId: property.projectId,
            triggeredBy,
          },
          // Deliberate override. Retry/retention come from the
          // gsc-freshness-probe queue's defaultJobOptions; `priority` is
          // ordering, kept from the original call site.
          { priority: 5 },
        );
        queued++;
        await recordRequiredAuditEvent(recordAuditEvent, {
          source: "admin",
          eventType: "queued",
          taskName: "gsc-freshness-probe",
          queueName: "gsc-freshness-probe",
          jobId,
          cronExpression: schedule.cronExpression,
          triggeredBy,
          projectId: property.projectId,
          projectGscPropertyId: property.id,
          status: "pending",
        });
      }
    } else if (schedule.id === "gsc-site-health") {
      const properties = await listProperties();

      for (const property of properties) {
        if (
          !property.gscConnection ||
          property.gscConnection.reauthRequiredAt
        ) {
          skipped++;
          continue;
        }

        // Same id as the nightly cron's: a property is queued once a day,
        // so a manual run cannot overlap the cron job (a repeat is a no-op).
        const jobId = gscSiteHealthJobId(property.id, now());
        await taskQueues.gscSiteHealth.add(
          jobId,
          {
            projectGscPropertyId: property.id,
            projectId: property.projectId,
            triggeredBy,
          },
          { jobId },
        );
        queued++;
        await recordRequiredAuditEvent(recordAuditEvent, {
          source: "admin",
          eventType: "queued",
          taskName: "gsc-site-health",
          queueName: "gsc-site-health",
          jobId,
          cronExpression: schedule.cronExpression,
          triggeredBy,
          projectId: property.projectId,
          projectGscPropertyId: property.id,
          status: "pending",
        });
      }
    } else if (schedule.id === "ga-incremental") {
      const properties = await listGaProperties();

      for (const property of properties) {
        // The nightly run skips the same cases: every call would only fail.
        if (
          gateOfSource(property) !== "ok" ||
          property.backfillStatus !== "completed"
        ) {
          skipped++;
          continue;
        }

        // Not the cron's daily id, which would make a manual run a silent
        // no-op after the nightly one. Two syncs of one property cannot
        // overlap: the processor takes a Redis lock per property.
        const jobId = `ga-incremental-manual-${property.id}-${now()}`;
        await taskQueues.gaIncremental.add(
          jobId,
          {
            analyticsSourceId: property.id,
            projectId: property.projectId,
            triggeredBy,
          },
          { jobId },
        );
        queued++;
        await recordRequiredAuditEvent(recordAuditEvent, {
          source: "admin",
          eventType: "queued",
          taskName: "ga-incremental",
          queueName: "ga-incremental",
          jobId,
          cronExpression: schedule.cronExpression,
          triggeredBy,
          projectId: property.projectId,
          status: "pending",
        });
      }
    } else if (schedule.id === "bing-sync") {
      const { sites, skipped: skippedSites } = await listBingSites();
      skipped += skippedSites;

      for (const site of sites) {
        // Not the cron's daily id, which would make a manual run a silent
        // no-op after the nightly one. Two syncs of one site cannot overlap:
        // the processor takes a Redis lock per site.
        const jobId = `bing-sync-manual-${site.id}-${now()}`;
        await taskQueues.bingSync.add(
          jobId,
          {
            projectId: site.projectId,
            siteId: site.id,
            trigger: "manual",
          },
          { jobId, priority: 5 },
        );
        queued++;
        await recordRequiredAuditEvent(recordAuditEvent, {
          source: "admin",
          eventType: "queued",
          taskName: "bing-sync",
          queueName: "bing-sync",
          jobId,
          cronExpression: schedule.cronExpression,
          triggeredBy,
          projectId: site.projectId,
          status: "pending",
        });
      }
    } else if (schedule.id === "serp-catch-up") {
      const jobId = `serp-catch-up-manual-${now()}`;
      await taskQueues.serpCatchUp.add(jobId, { triggeredBy });
      queued++;
      await recordRequiredAuditEvent(recordAuditEvent, {
        source: "admin",
        eventType: "queued",
        taskName: "serp-catch-up",
        queueName: "serp-catch-up",
        jobId,
        cronExpression: schedule.cronExpression,
        triggeredBy,
        status: "pending",
      });
    } else if (
      schedule.id === "daily-serp-tracking" ||
      schedule.id === "monthly-dataforseo-locations-sync" ||
      schedule.id === "daily-search-volume" ||
      schedule.id === "daily-onpage-rollup" ||
      schedule.id === "daily-ranking-alerts" ||
      schedule.id === "daily-recommendations" ||
      schedule.id === "weekly-ranking-summary" ||
      schedule.id === "daily-maintenance" ||
      schedule.id === "daily-search-opportunities" ||
      schedule.id === "daily-backlink-archive" ||
      schedule.id === "daily-domain-watch" ||
      schedule.id === "weekly-ai-visibility"
    ) {
      const fanOutConfig =
        schedule.id === "weekly-ai-visibility"
          ? {
              queue: taskQueues.aiVisibilityRun,
              queueName: "ai-visibility-run",
              jobPrefix: "ai-visibility-manual",
            }
          : schedule.id === "daily-serp-tracking"
            ? {
                queue: taskQueues.serpEnqueue,
                queueName: "serp-enqueue",
                jobPrefix: "serp-enqueue-manual",
              }
            : schedule.id === "monthly-dataforseo-locations-sync"
              ? {
                  queue: taskQueues.dataforseoLocationsSync,
                  queueName: "dataforseo-locations-sync",
                  jobPrefix: "dataforseo-locations-sync-manual",
                }
              : schedule.id === "daily-search-volume"
                ? {
                    queue: taskQueues.serpVolume,
                    queueName: "serp-volume",
                    jobPrefix: "serp-volume-manual",
                  }
                : schedule.id === "daily-onpage-rollup"
                  ? {
                      queue: taskQueues.onpageRollup,
                      queueName: "onpage-rollup",
                      jobPrefix: "onpage-rollup-manual",
                    }
                  : schedule.id === "daily-ranking-alerts"
                    ? {
                        queue: taskQueues.rankingAlerts,
                        queueName: "ranking-alerts",
                        jobPrefix: "ranking-alerts-manual",
                      }
                    : schedule.id === "daily-recommendations"
                      ? {
                          queue: taskQueues.recommendations,
                          queueName: "recommendations",
                          jobPrefix: "recommendations-manual",
                        }
                      : schedule.id === "daily-maintenance"
                        ? {
                            queue: taskQueues.maintenance,
                            queueName: "maintenance",
                            jobPrefix: "maintenance-manual",
                          }
                        : schedule.id === "daily-search-opportunities"
                          ? {
                              queue: taskQueues.searchOpportunities,
                              queueName: "search-opportunities",
                              jobPrefix: "search-opportunities-manual",
                            }
                          : schedule.id === "daily-backlink-archive"
                            ? {
                                queue: taskQueues.backlinkArchive,
                                queueName: "backlink-archive",
                                jobPrefix: "backlink-archive-manual",
                              }
                            : schedule.id === "daily-domain-watch"
                              ? {
                                  queue: taskQueues.domainWatch,
                                  queueName: "domain-watch",
                                  jobPrefix: "domain-watch-manual",
                                }
                              : {
                                  queue: taskQueues.rankingSummary,
                                  queueName: "ranking-summary",
                                  jobPrefix: "ranking-summary-manual",
                                };

      const jobId = `${fanOutConfig.jobPrefix}-${now()}`;
      await fanOutConfig.queue.add(jobId, { triggeredBy });
      queued++;
      await recordRequiredAuditEvent(recordAuditEvent, {
        source: "admin",
        eventType: "queued",
        taskName: fanOutConfig.queueName,
        queueName: fanOutConfig.queueName,
        jobId,
        cronExpression: schedule.cronExpression,
        triggeredBy,
        status: "pending",
      });
    } else {
      const projects = await listProjects();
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
        await queueConfig.queue.add(jobId, {
          projectId: project.id,
          triggeredBy,
        });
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
