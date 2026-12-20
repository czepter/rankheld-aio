/** Recurring audits and the daily tick that starts them. */

import * as runRepo from "#server/repositories/audit-run.repo";
import * as scheduleRepo from "#server/repositories/audit-schedule.repo";
import type { AuditScheduleRow } from "#server/repositories/audit-schedule.repo";
import { asSystem, type Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { publishProjectEvent } from "#server/services/events/project-events";
import { requireProjectAccess } from "#server/services/projects/access";
import { componentLogger } from "#server/infra/logger";

import { assertCrawlAllowed } from "./coverage";
import { endRun } from "./finish";
import { SILENT_AFTER_MS } from "./limits";
import { resolveAuditOptions, type AuditOptionsInput } from "./options";
import { hasRunJob } from "./queue";
import { startAuditRun } from "./runs";

import type { AuditScheduleFrequency } from "~~/shared/types/audit";

const log = componentLogger("auditSchedule");

function viewOfSchedule(row: AuditScheduleRow) {
  return {
    enabled: row.enabled,
    frequency: row.frequency,
    options: row.options,
    notifyOnNewCritical: row.notifyOnNewCritical,
    notifyOnWorsening: row.notifyOnWorsening,
    nextRunAt: row.nextRunAt,
    lastSkipReason: row.lastSkipReason,
    lastSkippedAt: row.lastSkippedAt,
  };
}

export function nextRunAfter(
  from: Date,
  frequency: AuditScheduleFrequency,
): Date {
  const next = new Date(from);
  if (frequency === "weekly") {
    next.setUTCDate(next.getUTCDate() + 7);
  } else {
    // The 31st has no counterpart in every month.
    const day = Math.min(next.getUTCDate(), 28);
    next.setUTCDate(day);
    next.setUTCMonth(next.getUTCMonth() + 1);
  }
  return next;
}

export async function getAuditSchedule(actor: Actor, projectCuid: string) {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const row = await scheduleRepo.findByProject(project.id);
  return { schedule: row ? viewOfSchedule(row) : null };
}

export async function putAuditSchedule(
  actor: Actor,
  projectCuid: string,
  input: {
    enabled: boolean;
    frequency: AuditScheduleFrequency;
    options: AuditOptionsInput;
    /** Left out, the stored choice stays; a new schedule mails. */
    notifyOnNewCritical?: boolean;
    /** Left out, the stored choice stays; a new schedule does not mail. */
    notifyOnWorsening?: boolean;
  },
  context: { renderAvailable: boolean },
) {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const options = resolveAuditOptions(
    input.options,
    project.rootUrl,
    context.renderAvailable,
  );
  // Switching a schedule off must work without a property.
  if (input.enabled) {
    await assertCrawlAllowed(project.id, options.startUrl);
  }
  const row = await scheduleRepo.upsert({
    projectId: project.id,
    frequency: input.frequency,
    options,
    enabled: input.enabled,
    ...(input.notifyOnNewCritical !== undefined && {
      notifyOnNewCritical: input.notifyOnNewCritical,
    }),
    ...(input.notifyOnWorsening !== undefined && {
      notifyOnWorsening: input.notifyOnWorsening,
    }),
    nextRunAt: nextRunAfter(new Date(), input.frequency),
    lastSkipReason: null,
    lastSkippedAt: null,
  });
  return { schedule: viewOfSchedule(row) };
}

/** Ends active runs that have neither a worker nor a job any more. */
export async function failSilentRuns(now: Date): Promise<number> {
  const silent = await runRepo.listSilent(
    new Date(now.getTime() - SILENT_AFTER_MS),
  );
  let ended = 0;
  for (const run of silent) {
    if (await hasRunJob(run.id)) continue;
    const done = await endRun(
      run.id,
      { status: "failed", stopReason: "worker_restart" },
      { publish: publishProjectEvent },
    );
    if (done) ended += 1;
  }
  return ended;
}

function skipReason(error: unknown): string {
  if (!(error instanceof ServiceError)) return "error";
  const reason = error.data?.reason;
  return typeof reason === "string" ? reason : error.message;
}

export async function runDueAuditSchedules(context: {
  now: Date;
  renderAvailable: boolean;
}): Promise<{ started: number; skipped: number }> {
  const { now, renderAvailable } = context;
  let started = 0;
  let skipped = 0;

  for (const schedule of await scheduleRepo.listDue(now)) {
    let reason: string | null = null;
    try {
      await startAuditRun(
        asSystem("site-audit-schedule"),
        schedule.projectCuid,
        schedule.options,
        { renderAvailable, trigger: "schedule" },
      );
      started += 1;
    } catch (error) {
      reason = skipReason(error);
      skipped += 1;
      log.warn(
        { err: error, projectId: schedule.projectId },
        "skipped a scheduled audit",
      );
    }
    await scheduleRepo.markTried(schedule.projectId, {
      nextRunAt: nextRunAfter(now, schedule.frequency),
      lastSkipReason: reason,
      lastSkippedAt: reason ? now : null,
    });
  }

  return { started, skipped };
}
