import { findPageForCwvOnDiscovery } from "#server/services/cwv/on-discovery";
import { recordCwvRun, recordFailedCwvRun } from "#server/services/cwv/runs";
import {
  createErrorEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";
import { missingRow, toJobError } from "../lib/job-failures";
import { componentLogger } from "#server/infra/logger";
import { jobLogger } from "../lib/job-logger";

import { durationOf, eventMetrics, measureUrl } from "../lib/cwv-measure";

import type { LighthouseDevice } from "~~/shared/types/lighthouse";

/** Module-level for the Browserless helper; rebound per job in the processor. */
const log = componentLogger("cwvOnDiscovery");

interface CwvOnDiscoveryJob {
  data: {
    pageId: number;
    pageUrl: string;
    /** Mobile when a job from before desktop existed carries none. */
    device?: LighthouseDevice;
  };
}

/**
 * Lighthouse run for one page. The client checks the URL before the browser
 * sees it.
 */
async function measure(pageUrl: string, device: LighthouseDevice) {
  try {
    return await measureUrl(pageUrl, device);
  } catch (error) {
    log.warn({ err: error, pageUrl, device }, "Lighthouse run failed");
    throw error;
  }
}

export async function processCwvOnDiscovery(job: CwvOnDiscoveryJob) {
  const { pageId, pageUrl } = job.data;
  const device = job.data.device ?? "mobile";

  const log = jobLogger(job).child({ pageId, pageUrl, device });

  // Captured as soon as the page resolves so the failure path below can write
  // a `cwv_runs` row: the projectId is a NOT NULL column there, and the only
  // way to learn it is this lookup.
  let effectiveProjectId: number | undefined;

  try {
    // Load page with project info
    const page = await findPageForCwvOnDiscovery(pageId);

    if (!page) {
      // Dead-letter: page-discovery enqueues one CWV job per discovered page,
      // so a page deleted between discovery and this job is routine — and
      // retrying it three times with backoff never finds it.
      throw missingRow(`Page ${pageId} not found`);
    }

    const projectId = page.projectId;
    effectiveProjectId = projectId;

    log.debug("running Lighthouse");
    const measurement = await measure(pageUrl, device);
    const { metrics, scores } = measurement;

    const cwvRun = await recordCwvRun({
      pageId,
      projectId,
      device,
      metrics,
      scores,
      failedAudits: measurement.failedAudits,
      lighthouseVersion: measurement.lighthouseVersion,
      runDurationMs: measurement.durationMs,
    });

    log.info(
      {
        projectId,
        cwvRunCuid: cwvRun.cuid,
        lcp: metrics.lcp,
        fid: metrics.fid,
        cls: metrics.cls,
        tbt: metrics.tbt,
        performanceScore: scores.performanceScore,
        durationMs: measurement.durationMs,
      },
      "stored CWV run",
    );

    // Publish CwvRunEvent
    await publishProjectEvent(projectId, {
      type: "cwv-run",
      timestamp: new Date().toISOString(),
      metadata: {
        page_url: pageUrl,
        device,
        metrics: eventMetrics(metrics),
        scores: {
          performance: scores.performanceScore,
          accessibility: scores.accessibilityScore,
          best_practices: scores.bestPracticesScore,
          seo: scores.seoScore,
          pwa: scores.pwaScore,
        },
      },
    });

    return {
      status: "success",
      pageId,
      pageUrl,
      device,
      cwvRunId: cwvRun.cuid,
      metrics,
      scores,
    };
  } catch (error) {
    log.error({ err: error }, "CWV run failed");

    // Return error with details for retry logic
    if (error instanceof Error && error.message.includes("timeout")) {
      log.warn(
        { retry: "exponential-backoff" },
        "Lighthouse timed out; the job will be retried",
      );
    }

    const errorMessage = error instanceof Error ? error.message : String(error);

    // Leave a trace. Until now a failed run wrote nothing whatsoever — no
    // row, no event — so "this page has never been measured" and "every
    // measurement of this page has failed" looked identical in the database
    // and no dashboard could tell them apart. The row carries null metrics
    // and is filtered out of the CWV report by
    // `listByProjectIdOrderedByCapturedAtDesc`, so it records the failure
    // without letting an unmeasured page render as a perfect one.
    //
    // Both writes are best-effort: a failing audit write must not replace the
    // real error with its own, which would hide the cause of the failure it
    // exists to record.
    if (effectiveProjectId !== undefined) {
      try {
        await recordFailedCwvRun({
          pageId,
          projectId: effectiveProjectId,
          device,
          errorMessage,
          runDurationMs: durationOf(error),
        });
      } catch (writeError) {
        log.error({ err: writeError }, "failed to record the failed CWV run");
      }

      try {
        await publishProjectEvent(
          effectiveProjectId,
          createErrorEvent(`CWV run failed for ${pageUrl}: ${errorMessage}`),
        );
      } catch (publishError) {
        log.error(
          { err: publishError },
          "failed to publish the CWV failure event",
        );
      }
    }

    throw toJobError(error);
  }
}
