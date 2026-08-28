import {
  findPageForCwvOnDiscovery,
  insertCwvRun,
  insertFailedCwvRun,
} from "#server/services/cwv/on-discovery";
import {
  createErrorEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";
import { missingRow, toJobError } from "../lib/job-failures";
import { componentLogger } from "#server/infra/logger";
import { jobLogger } from "../lib/job-logger";

import { validateUrl, UrlValidationError } from "../lib/url-validator";
import {
  BROWSERLESS_PERFORMANCE_TIMEOUT_MS,
  browserlessTimeoutMessage,
  createBrowserlessPerformancePayload,
  createBrowserlessRequest,
  extractBrowserlessPerformance,
  getBrowserlessMissingConfigMessage,
  hasAnyPerformanceMetric,
  isBrowserlessConfigured,
} from "../lib/browserless";
/** Module-level for the Browserless helper; rebound per job in the processor. */
const log = componentLogger("cwvOnDiscovery");

interface CwvOnDiscoveryJob {
  data: {
    pageId: number;
    pageUrl: string;
  };
}

/**
 * Call Browserless /performance endpoint with timeout and error handling
 * Validates URL before request to prevent SSRF
 */
async function fetchBrowserlessPerformance(
  pageUrl: string,
  timeoutMs: number = BROWSERLESS_PERFORMANCE_TIMEOUT_MS,
): Promise<unknown> {
  if (!isBrowserlessConfigured()) {
    throw new Error(getBrowserlessMissingConfigMessage());
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Validate URL before request to prevent SSRF (pins IP for TOCTOU protection)
    try {
      await validateUrl(pageUrl);
    } catch (error) {
      if (error instanceof UrlValidationError) {
        log.warn({ pageUrl, reason: error.message }, "URL failed validation");
        throw error;
      }
      throw error;
    }

    const browserlessRequest = createBrowserlessRequest("/performance");

    const response = await fetch(browserlessRequest.url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...browserlessRequest.headers,
      },
      body: JSON.stringify(createBrowserlessPerformancePayload(pageUrl)),
    });

    if (!response.ok) {
      throw new Error(
        `Browserless error: ${response.status} ${response.statusText}`,
      );
    }

    return await response.json();
  } catch (error: unknown) {
    const err = error as Error & { name?: string };
    log.warn({ err: error }, "Browserless /performance failed");

    if (err.name === "AbortError") {
      throw new Error(browserlessTimeoutMessage(timeoutMs), { cause: error });
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function processCwvOnDiscovery(job: CwvOnDiscoveryJob) {
  const { pageId, pageUrl } = job.data;

  const log = jobLogger(job).child({ pageId, pageUrl });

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

    // Call Browserless /performance endpoint
    log.debug("calling Browserless");
    const browserlessResponse = await fetchBrowserlessPerformance(pageUrl);

    // Extract metrics and scores
    const { metrics, scores } =
      extractBrowserlessPerformance(browserlessResponse);

    // A response we cannot read a single metric out of is a failed run, not a
    // measurement of nothing: stored as null columns it is indistinguishable
    // from a page that was never measured, and the CWV report used to read
    // those nulls as 0 — which scores "good" on every vital. Falls through to
    // the catch below, which writes the row with an `errorMessage` on it.
    if (!hasAnyPerformanceMetric(metrics)) {
      throw new Error(
        "Browserless /performance returned no Lighthouse metrics",
      );
    }

    // Upsert into cwv_runs
    const cwvRun = await insertCwvRun({
      pageId,
      projectId,
      device: "mobile",
      lcp: metrics.lcp ?? null,
      fid: metrics.fid ?? null,
      inp: metrics.inp ?? null,
      cls: metrics.cls ?? null,
      fcp: metrics.fcp ?? null,
      performanceScore: scores.performanceScore,
      accessibilityScore: scores.accessibilityScore,
      bestPracticesScore: scores.bestPracticesScore,
      seoScore: scores.seoScore,
    });

    log.info(
      {
        projectId,
        cwvRunCuid: cwvRun[0]?.cuid,
        lcp: metrics.lcp,
        fid: metrics.fid,
        cls: metrics.cls,
        inp: metrics.inp,
        performanceScore: scores.performanceScore,
      },
      "stored CWV run",
    );

    // Publish CwvRunEvent
    await publishProjectEvent(projectId, {
      type: "cwv-run",
      timestamp: new Date().toISOString(),
      metadata: {
        page_url: pageUrl,
        metrics,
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
      cwvRunId: cwvRun[0]?.cuid,
      metrics,
      scores,
    };
  } catch (error) {
    log.error({ err: error }, "CWV run failed");

    // Return error with details for retry logic
    if (error instanceof Error && error.message.includes("timeout")) {
      log.warn(
        { retry: "exponential-backoff" },
        "Browserless timed out; the job will be retried",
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
        await insertFailedCwvRun({
          pageId,
          projectId: effectiveProjectId,
          errorMessage,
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
