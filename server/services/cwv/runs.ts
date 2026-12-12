/**
 * Writing the outcome of one Lighthouse run of a known page, for either
 * device. The processors keep what is not a database call (running Lighthouse,
 * reading its result, events).
 */

import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as cwvRunDetailRepo from "#server/repositories/cwv-run-detail.repo";
import { componentLogger } from "#server/infra/logger";

import type {
  LighthouseDevice,
  LighthouseFailedAudit,
} from "~~/shared/types/lighthouse";

const log = componentLogger("cwvRuns");

/** A page is measured for desktop when its last desktop run is older. */
export const CWV_DESKTOP_INTERVAL_DAYS = 28;

/**
 * Desktop runs one project may be given in a day (24 hours, runs of any
 * outcome counted). A project of many thousand pages is measured over days
 * rather than flooding the one browser slot.
 */
export const CWV_DESKTOP_DAILY_CAP = 50;
/**
 * BullMQ serves jobs without a priority first, so the mobile runs of the same
 * queue go before every desktop run.
 */
export const CWV_DESKTOP_JOB_PRIORITY = 10;

export type CwvRunMetrics = {
  /** Seconds. */
  lcp: number | null;
  fid: number | null;
  inp: number | null;
  cls: number | null;
  /** Seconds. */
  fcp: number | null;
  ttfb: number | null;
  si: number | null;
  tbt: number | null;
  tti: number | null;
};

export type CwvRunScores = {
  performanceScore: number | null;
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
};

export async function recordCwvRun(input: {
  pageId: number;
  projectId: number;
  device: LighthouseDevice;
  metrics: CwvRunMetrics;
  scores: CwvRunScores;
  failedAudits: LighthouseFailedAudit[];
  lighthouseVersion: string | null;
  runDurationMs: number;
}) {
  const { metrics, scores } = input;
  const [run] = await cwvRunRepo.insertRun({
    pageId: input.pageId,
    projectId: input.projectId,
    device: input.device,
    lcp: metrics.lcp,
    fid: metrics.fid,
    // Stored as measured; the readers hide it (see `hideLabInp` in
    // cwv-run.repo.ts): a lab run has no INP.
    inp: metrics.inp,
    cls: metrics.cls,
    fcp: metrics.fcp,
    ttfb: metrics.ttfb,
    speedIndex: metrics.si,
    tbt: metrics.tbt,
    tti: metrics.tti,
    performanceScore: scores.performanceScore,
    accessibilityScore: scores.accessibilityScore,
    bestPracticesScore: scores.bestPracticesScore,
    seoScore: scores.seoScore,
    lighthouseVersion: input.lighthouseVersion,
    runDurationMs: input.runDurationMs,
  });

  // The run is stored either way; a retry would measure the page again.
  try {
    await cwvRunDetailRepo.upsert({
      projectId: input.projectId,
      pageId: input.pageId,
      device: input.device,
      runCuid: run!.cuid,
      capturedAt: run!.capturedAt,
      failedAudits: input.failedAudits,
    });
  } catch (error) {
    log.error(
      { err: error, pageId: input.pageId, device: input.device },
      "storing the failed audits of a run failed",
    );
  }
  return run!;
}

/**
 * Records that a run was attempted and failed. A failure used to write
 * nothing, so a page that had never been measured and one whose every
 * measurement failed for months looked the same in the database. The row
 * carries an error and no metrics; the readers in cwv-run.repo.ts leave it
 * out, so a failure cannot render as a page that scores "good" on every
 * vital.
 */
export async function recordFailedCwvRun(input: {
  pageId: number;
  projectId: number;
  device: LighthouseDevice;
  errorMessage: string;
  runDurationMs: number | null;
}) {
  return cwvRunRepo.insertRun({
    pageId: input.pageId,
    projectId: input.projectId,
    device: input.device,
    errorMessage: input.errorMessage.slice(0, 1000),
    runDurationMs: input.runDurationMs,
  });
}

/**
 * Of these pages, the ones whose last successful desktop run is too old, as
 * many as the project's daily cap leaves room for. The rest are due again at
 * the next discovery.
 */
export async function pagesDueForDesktop(
  projectId: number,
  pageIds: number[],
  now: Date = new Date(),
): Promise<number[]> {
  const since = new Date(
    now.getTime() - CWV_DESKTOP_INTERVAL_DAYS * 24 * 3_600_000,
  );
  const due = await cwvRunRepo.pageIdsWithoutSuccessSince(
    projectId,
    pageIds,
    "desktop",
    since,
  );
  if (due.length === 0) return due;
  const today = await cwvRunRepo.countRunsSince(
    projectId,
    "desktop",
    new Date(now.getTime() - 24 * 3_600_000),
  );
  return due.slice(0, Math.max(0, CWV_DESKTOP_DAILY_CAP - today));
}
