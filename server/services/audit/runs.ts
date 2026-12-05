/** What a project's owner can do with audit runs. */

import * as pageRepo from "#server/repositories/audit-page.repo";
import type { AuditPageRow } from "#server/repositories/audit-page.repo";
import * as runRepo from "#server/repositories/audit-run.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";
import { isSystemContext, type Actor } from "#server/services/context";
import { isUniqueViolation, ServiceError } from "#server/services/errors";
import { publishProjectEvent } from "#server/services/events/project-events";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { componentLogger } from "#server/infra/logger";

import { assertCrawlAllowed } from "./coverage";
import { endRun, removeRunData } from "./finish";
import { NO_WORKER_AFTER_MS } from "./limits";
import { resolveAuditOptions, type AuditOptionsInput } from "./options";
import { enqueueRun, removeRunJob } from "./queue";

import type { AuditTrigger } from "~~/shared/types/audit";

const log = componentLogger("auditRuns");

export type AuditRunView = ReturnType<typeof viewOfRun>;

function viewOfRun(run: AuditRunRow) {
  return {
    cuid: run.cuid,
    status: run.status,
    stopReason: run.stopReason,
    trigger: run.trigger,
    options: run.options,
    startUrl: run.startUrl,
    scopeHosts: run.scopeHosts,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    cancelRequestedAt: run.cancelRequestedAt,
    pagesCrawled: run.pagesCrawled,
    pagesFailed: run.pagesFailed,
    urlsSkippedRobots: run.urlsSkippedRobots,
    urlsSkippedExcluded: run.urlsSkippedExcluded,
    urlsDropped: run.urlsDropped,
    frontierRemaining: run.frontierRemaining,
    renderedPages: run.renderedPages,
    isComplete: run.isComplete,
    blockReason: run.blockReason,
    errorMessage: run.errorMessage,
    summary: run.summary,
    prunedAt: run.prunedAt,
  };
}

function viewOfPage({
  runId: _run,
  pageId: _page,
  id: _id,
  ...page
}: AuditPageRow) {
  return page;
}

const isActive = (run: AuditRunRow) =>
  run.status === "queued" || run.status === "running";

async function findRun(actor: Actor, projectCuid: string, runCuid: string) {
  const project = await requireOwnedProject(actor, projectCuid);
  const run = await runRepo.findByCuidAndProject(runCuid, project.id);
  if (!run) throw new ServiceError(404, "Audit run not found");
  return { project, run };
}

export async function startAuditRun(
  actor: Actor,
  projectCuid: string,
  input: AuditOptionsInput,
  context: { renderAvailable: boolean; trigger?: AuditTrigger },
): Promise<AuditRunView> {
  const project = await requireOwnedProject(actor, projectCuid);
  const options = resolveAuditOptions(
    input,
    project.rootUrl,
    context.renderAvailable,
  );
  // Before anything is asked of the site; the worker checks once more.
  await assertCrawlAllowed(project.id, options.startUrl);

  let run: AuditRunRow;
  try {
    run = await runRepo.insert({
      projectId: project.id,
      trigger: context.trigger ?? "manual",
      createdBy: isSystemContext(actor) ? null : actor,
      options,
      startUrl: options.startUrl,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "AUDIT_RUN_ACTIVE");
    }
    throw error;
  }

  try {
    await enqueueRun(run.id, project.id);
  } catch (error) {
    log.error({ err: error, runId: run.id }, "could not queue the audit run");
    await runRepo.finish(run.id, {
      status: "failed",
      stopReason: "error",
      errorMessage: "QUEUE_UNAVAILABLE",
      finishedAt: new Date(),
    });
    throw new ServiceError(503, "The audit could not be queued");
  }

  return viewOfRun(run);
}

export async function listAuditRuns(
  actor: Actor,
  projectCuid: string,
  options: { cursor?: string; limit: number },
) {
  const project = await requireOwnedProject(actor, projectCuid);
  let beforeId: number | undefined;
  if (options.cursor) {
    const last = await runRepo.findByCuidAndProject(options.cursor, project.id);
    if (!last) throw new ServiceError(400, "Unknown cursor");
    beforeId = last.id;
  }
  const rows = await runRepo.listByProject(project.id, {
    beforeId,
    limit: options.limit + 1,
  });
  const runs = rows.slice(0, options.limit);
  return {
    runs: runs.map(viewOfRun),
    nextCursor: rows.length > options.limit ? runs.at(-1)!.cuid : null,
  };
}

export async function getAuditRun(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
): Promise<AuditRunView> {
  const { run } = await findRun(actor, projectCuid, runCuid);
  return viewOfRun(run);
}

export async function listAuditPages(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
  options: { cursor?: number; limit: number },
) {
  const { run } = await findRun(actor, projectCuid, runCuid);
  const rows = await pageRepo.listByRun(run.id, {
    afterId: options.cursor,
    limit: options.limit + 1,
  });
  const pages = rows.slice(0, options.limit);
  return {
    pages: pages.map(viewOfPage),
    nextCursor: rows.length > options.limit ? pages.at(-1)!.id : null,
  };
}

/** Whether a worker is crawling this run right now. */
function hasWorker(run: AuditRunRow): boolean {
  return (
    run.status === "running" &&
    !!run.heartbeatAt &&
    Date.now() - run.heartbeatAt.getTime() < NO_WORKER_AFTER_MS
  );
}

export async function cancelAuditRun(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
): Promise<AuditRunView> {
  const { run } = await findRun(actor, projectCuid, runCuid);
  if (!isActive(run)) throw new ServiceError(409, "AUDIT_RUN_NOT_ACTIVE");

  await runRepo.requestCancel(run.id, new Date());
  // A crawling worker sees the request within a second and ends the run
  // itself; without one, nobody else would.
  if (!hasWorker(run)) {
    await removeRunJob(run.id);
    await endRun(
      run.id,
      { status: "cancelled", stopReason: "cancelled" },
      { publish: publishProjectEvent },
    );
  }
  const current = await runRepo.findById(run.id);
  return viewOfRun(current ?? run);
}

export async function rerunAuditRun(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
  context: { renderAvailable: boolean },
): Promise<AuditRunView> {
  const { run } = await findRun(actor, projectCuid, runCuid);
  return startAuditRun(actor, projectCuid, run.options, context);
}

export async function deleteAuditRun(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
): Promise<void> {
  const { run } = await findRun(actor, projectCuid, runCuid);
  if (isActive(run)) {
    // Ends it first: the crawling worker stops when it sees that.
    await runRepo.finish(run.id, {
      status: "cancelled",
      stopReason: "cancelled",
      finishedAt: new Date(),
    });
    await removeRunJob(run.id);
  }
  await removeRunData(run.id);
  await runRepo.remove(run.id);
}
