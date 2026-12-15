/** Ending a run: its link graph, its summary and what older runs give up. */

import * as findingRepo from "#server/repositories/audit-finding.repo";
import * as lighthouseRepo from "#server/repositories/audit-lighthouse-run.repo";
import * as frontierRepo from "#server/repositories/audit-frontier.repo";
import * as linkRepo from "#server/repositories/audit-link.repo";
import * as pageRepo from "#server/repositories/audit-page.repo";
import * as runRepo from "#server/repositories/audit-run.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";
import { componentLogger } from "#server/infra/logger";

import { GRAPH_CHECKS } from "./checks/registry";
import {
  DEEP_PAGE_DEPTH,
  SLOW_RESPONSE_MS,
  THIN_CONTENT_WORDS,
} from "./checks/thresholds";
import { evaluateRun, type Evaluation } from "./checks/evaluate";
import { publishFinished, type PublishAuditEvent } from "./events";
import { fullRunsKept } from "./limits";
import { mailAuditChanges } from "./notify";

import type {
  AuditBlockReason,
  AuditCrawlResult,
  AuditRunProfile,
  AuditRunStatus,
  AuditStopReason,
} from "~~/shared/types/audit";

const log = componentLogger("auditFinish");

export type AuditOutcome = {
  status: Exclude<AuditRunStatus, "queued" | "running">;
  stopReason: AuditStopReason;
  blockReason?: AuditBlockReason;
  errorMessage?: string;
};

const LINK_PAGES_PER_STATEMENT = 500;
const DELETE_BATCH = 5_000;
const FAILED_RESULTS = new Set<AuditCrawlResult>([
  "error_http",
  "error_network",
  "blocked",
  "rate_limited",
]);

/** Counts towards `pagesFailed`. */
export const isFailedResult = (result: AuditCrawlResult) =>
  FAILED_RESULTS.has(result);

/** Link targets, click depth, inbound links and the project's own pages. */
async function buildGraph(run: AuditRunRow): Promise<void> {
  const ids = await pageRepo.listIds(run.id);
  for (let i = 0; i < ids.length; i += LINK_PAGES_PER_STATEMENT) {
    const batch = ids.slice(i, i + LINK_PAGES_PER_STATEMENT);
    await linkRepo.resolveTargets(run.id, batch[0]!, batch.at(-1)!);
  }
  await pageRepo.linkToProjectPages(run.id, run.projectId);

  await pageRepo.setStartDepth(run.id);
  for (let depth = 0; ; depth += 1) {
    while ((await pageRepo.spreadDepthOverRedirects(run.id, depth)) > 0);
    if ((await pageRepo.spreadDepthOverLinks(run.id, depth)) === 0) break;
  }
  await pageRepo.setInboundCounts(run.id);
}

function profileOf(counts: pageRepo.AuditPageProfile): AuditRunProfile {
  return {
    content: {
      thin: counts.thin,
      missingAlt: counts.missingAlt,
      noindex: counts.noindex,
      missingTitle: counts.missingTitle,
      missingDescription: counts.missingDescription,
    },
    speed: {
      responseBuckets: {
        under200: counts.under200,
        under500: counts.under500,
        under1000: counts.under1000,
        atLeast1000: counts.atLeast1000,
      },
      slow: counts.slow,
      slowMs: SLOW_RESPONSE_MS,
      avgBytes: counts.avgBytes,
    },
    structure: {
      depth: {
        d0: counts.d0,
        d1: counts.d1,
        d2: counts.d2,
        d3: counts.d3,
        d4: counts.d4,
        d5plus: counts.d5plus,
      },
      orphans: counts.orphans,
      inSitemap: counts.inSitemap,
      sitemapCompared: counts.sitemapCompared,
    },
  };
}

/**
 * `profile` is counted only when asked for: a run that is not completed has
 * its pages counted once, after its graph is built.
 */
async function summarize(
  run: AuditRunRow,
  finishedAt: Date,
  options: { profile: boolean; isComplete: boolean },
) {
  const byResult: Record<string, number> = {};
  for (const row of await pageRepo.countByResult(run.id)) {
    byResult[row.crawlResult] = row.total;
  }
  const byStatusClass: Record<string, number> = {};
  for (const row of await pageRepo.countByStatusClass(run.id)) {
    if (row.statusClass !== null) {
      byStatusClass[`${row.statusClass}xx`] = row.total;
    }
  }
  const total = Object.values(byResult).reduce((sum, n) => sum + n, 0);
  const failed = Object.entries(byResult)
    .filter(([result]) => isFailedResult(result as AuditCrawlResult))
    .reduce((sum, [, n]) => sum + n, 0);

  const profile = options.profile
    ? profileOf(
        await pageRepo.profileOf(run.id, {
          thinWords: THIN_CONTENT_WORDS,
          slowMs: SLOW_RESPONSE_MS,
          deepFrom: DEEP_PAGE_DEPTH,
          // Orphans are only counted where the orphan check would judge them.
          orphans: GRAPH_CHECKS["orphan-page"].applies({
            isComplete: options.isComplete,
            excludePaths: run.options.excludePaths,
          }),
        }),
      )
    : undefined;

  return {
    total,
    failed,
    summary: {
      pages: total,
      pagesFailed: failed,
      byResult,
      byStatusClass,
      maxClickDepth: await pageRepo.maxClickDepth(run.id),
      renderedPages: run.renderedPages,
      durationMs: run.startedAt
        ? finishedAt.getTime() - run.startedAt.getTime()
        : 0,
      avgResponseTimeMs: await pageRepo.averageResponseTime(run.id),
      ...(profile && { profile }),
    },
  };
}

/** A run ends whether or not it could be judged. */
async function judge(run: AuditRunRow): Promise<Partial<Evaluation>> {
  try {
    return await evaluateRun(run);
  } catch (error) {
    log.error({ err: error, runId: run.id }, "evaluating the audit failed");
    return {};
  }
}

/**
 * Ends an active run, once. A completed run gets its graph and its findings
 * before it says so; any other says it is over first, so that a cancel takes
 * effect at once.
 * `null` when the run was no longer this caller's to end.
 */
export async function endRun(
  runId: number,
  outcome: AuditOutcome,
  options: {
    publish: PublishAuditEvent;
    now?: () => number;
    workerToken?: string;
  },
): Promise<AuditRunRow | null> {
  const { publish, workerToken, now = Date.now } = options;
  const run = await runRepo.findById(runId);
  if (!run || (run.status !== "queued" && run.status !== "running")) {
    return null;
  }
  if (workerToken && run.workerToken !== workerToken) return null;

  const finishedAt = new Date(now());
  const frontier = await frontierRepo.countByState(run.id);
  const remaining = frontier.pending + frontier.in_flight;
  const completed = outcome.status === "completed";
  if (completed) await buildGraph(run);

  // Complete: everything found was fetched and no limit cut anything off.
  const isComplete =
    completed &&
    outcome.stopReason === "finished" &&
    remaining === 0 &&
    run.urlsDropped === 0;
  const first = await summarize(run, finishedAt, {
    profile: completed,
    isComplete,
  });
  const values = {
    status: outcome.status,
    stopReason: outcome.stopReason,
    blockReason: outcome.blockReason ?? null,
    errorMessage: outcome.errorMessage ?? null,
    finishedAt,
    pagesCrawled: first.total,
    pagesFailed: first.failed,
    urlsSkippedRobots: frontier.robots,
    urlsSkippedExcluded: frontier.excluded,
    frontierRemaining: remaining,
    isComplete,
  };
  const { judgedChecks, ...evaluation } = completed
    ? await judge({ ...run, ...values })
    : {};
  let ended = await runRepo.finish(
    run.id,
    {
      ...values,
      judgedChecks: judgedChecks ?? null,
      summary: { ...first.summary, ...evaluation },
    },
    workerToken,
  );
  if (!ended) return null;

  if (!completed) {
    await buildGraph(run);
    const { judgedChecks: judged, ...judgement } = await judge(ended);
    const summary = {
      ...(await summarize(run, finishedAt, { profile: true, isComplete }))
        .summary,
      ...judgement,
    };
    const patch = { summary, judgedChecks: judged ?? null };
    await runRepo.update(run.id, patch);
    ended = { ...ended, ...patch };
  }
  await frontierRepo.removeByRun(run.id);
  await publishFinished(publish, ended);
  try {
    await mailAuditChanges(ended);
  } catch (error) {
    log.error({ err: error, runId }, "mailing new critical findings failed");
  }

  try {
    await pruneRuns(run.projectId, finishedAt);
  } catch (error) {
    // The run is over either way; the next one prunes again.
    log.error({ err: error, runId }, "pruning audit runs failed");
  }
  return ended;
}

/** Removes findings, pages and links in batches. */
export async function removeRunData(runId: number): Promise<void> {
  while ((await findingRepo.removeBatch(runId, DELETE_BATCH)) > 0);
  while ((await linkRepo.removeBatch(runId, DELETE_BATCH)) > 0);
  while ((await pageRepo.removeBatch(runId, DELETE_BATCH)) > 0);
  // At most 20 rows, each with its payload.
  await lighthouseRepo.removeByRun(runId);
  await frontierRepo.removeByRun(runId);
}

/**
 * Keeps the pages of the last completed or blocked runs, and of the run that
 * ended last, whatever it ended as. Older runs keep their summary.
 */
export async function pruneRuns(projectId: number, now: Date): Promise<void> {
  const ended = await runRepo.listEndedUnpruned(projectId);
  const kept = new Set(
    ended
      .filter(({ status }) => status === "completed" || status === "blocked")
      .slice(0, fullRunsKept())
      .map(({ id }) => id),
  );
  if (ended[0]) kept.add(ended[0].id);

  for (const { id } of ended) {
    if (kept.has(id)) continue;
    await removeRunData(id);
    await runRepo.update(id, { prunedAt: now });
  }
}
