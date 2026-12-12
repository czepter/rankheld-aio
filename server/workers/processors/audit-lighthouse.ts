import { UnrecoverableError } from "bullmq";

import {
  findMeasurement,
  recordFailedMeasurement,
  recordMeasurement,
} from "#server/services/audit/lighthouse";
import { componentLogger } from "#server/infra/logger";

import { isBrowserlessConfigured } from "../lib/browserless";
import { durationOf, measureUrl } from "../lib/cwv-measure";
import { compressPayload } from "../lib/lighthouse-result";
import { missingRow, toJobError } from "../lib/job-failures";
import { jobLogger } from "../lib/job-logger";

const log = componentLogger("auditLighthouse");

interface AuditLighthouseJob {
  data: unknown;
  id?: string;
  attemptsMade?: number;
  opts?: { attempts?: number };
}

/** BullMQ counts a failure in `attemptsMade` only after the processor threw. */
const isLastAttempt = (job: AuditLighthouseJob) =>
  (job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1);

/**
 * One Lighthouse measurement of a page of an audit run, for one device. The
 * run is long over; this only fills in the row that was made for it.
 */
export async function processAuditLighthouse(job: AuditLighthouseJob) {
  const { lighthouseRunId } = job.data as {
    lighthouseRunId: number;
    runId: number;
    projectId: number;
  };
  const jobLog = jobLogger(job).child({ lighthouseRunId });

  const found = await findMeasurement(lighthouseRunId);
  // The run was deleted or pruned; nothing will ever read this result.
  if (!found || !found.run) {
    throw missingRow(`Audit Lighthouse run ${lighthouseRunId} not found`);
  }
  const { row } = found;
  const runId = row.runId;

  if (!isBrowserlessConfigured()) {
    await recordFailedMeasurement(row.id, runId, {
      errorMessage: "BROWSERLESS_NOT_CONFIGURED",
      runDurationMs: 0,
    });
    throw new UnrecoverableError("Browserless is not configured");
  }

  try {
    const measurement = await measureUrl(row.url, row.device);
    const { metrics, scores } = measurement;
    await recordMeasurement(row.id, runId, {
      lcp: metrics.lcp,
      fid: metrics.fid,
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
      failedAudits: measurement.failedAudits,
      payloadGz: compressPayload(measurement.result),
      lighthouseVersion: measurement.lighthouseVersion,
      runDurationMs: measurement.durationMs,
    });
    jobLog.info(
      { device: row.device, durationMs: measurement.durationMs },
      "stored audit Lighthouse run",
    );
    return { status: "success", device: row.device, url: row.url };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    jobLog.warn({ err: error, url: row.url }, "audit Lighthouse run failed");
    const jobError = toJobError(error);
    // Only the last attempt settles the row: an earlier one may still succeed.
    // A permanent error stops BullMQ after this attempt, so it settles too.
    if (isLastAttempt(job) || jobError instanceof UnrecoverableError) {
      try {
        await recordFailedMeasurement(row.id, runId, {
          errorMessage,
          runDurationMs: durationOf(error) ?? 0,
        });
      } catch (writeError) {
        log.error(
          { err: writeError },
          "recording the failed measurement failed",
        );
      }
    }
    throw jobError;
  }
}
