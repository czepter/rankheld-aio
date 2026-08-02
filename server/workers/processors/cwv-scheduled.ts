import { asSystem } from "#server/services/context";
import {
  insertCwvRun,
  insertFailedCwvRun,
  sampleProjectPages,
  touchProjectUpdatedAt,
} from "#server/services/cwv/scheduled";
import { findProjectByIdAsSystem } from "#server/services/projects/ownership";
import { publishProjectEvent } from "#server/services/events/project-events";
import { missingRow, toJobError } from "../lib/job-failures";
import { componentLogger } from "#server/infra/logger";
import { jobLogger } from "../lib/job-logger";

import { validateUrl, UrlValidationError } from "../lib/url-validator";
import {
  BROWSERLESS_PERFORMANCE_TIMEOUT_MS,
  browserlessTimeoutMessage,
  createBrowserlessPerformancePayload,
  createBrowserlessRequest,
  getBrowserlessMissingConfigMessage,
  isBrowserlessConfigured,
} from "../lib/browserless";
/** Module-level for the Browserless helper; rebound per job in the processor. */
const log = componentLogger("cwvScheduled");

interface BrowserlessPerformanceResponse {
  data?: {
    statusCode?: number;
    finalUrl?: string;
    lighthouse?: {
      scores?: {
        performance?: number;
        accessibility?: number;
        "best-practices"?: number;
        seo?: number;
        pwa?: number;
      };
    };
    metrics?: {
      lcp?: number;
      fid?: number;
      cls?: number;
      inp?: number;
      ttfb?: number;
      fcp?: number;
      si?: number;
    };
  };
}

interface CwvScheduledJob {
  data: {
    projectId: number;
    triggeredBy: string;
  };
}

/**
 * Extract Core Web Vitals metrics from Browserless /performance response
 */
function extractMetrics(
  response: BrowserlessPerformanceResponse,
): Record<string, number | null> {
  const metrics = response.data?.metrics || {};

  // `?? null`, not `|| null`: a Core Web Vital of exactly 0 is a real
  // measurement, and the falsy check discarded it — storing a genuine 0
  // identically to "this page was never measured".
  return {
    lcp: metrics.lcp ?? null,
    fid: metrics.fid ?? null,
    cls: metrics.cls ?? null,
    inp: metrics.inp ?? null,
    ttfb: metrics.ttfb ?? null,
    fcp: metrics.fcp ?? null,
    si: metrics.si ?? null,
  };
}

/**
 * Extract Lighthouse scores from Browserless /performance response
 */
function extractLighthouseScores(response: BrowserlessPerformanceResponse): {
  performanceScore: number | null;
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
  pwaScore: number | null;
} {
  const scores = response.data?.lighthouse?.scores || {};

  return {
    performanceScore: scores.performance ?? null,
    accessibilityScore: scores.accessibility ?? null,
    bestPracticesScore: scores["best-practices"] ?? null,
    seoScore: scores.seo ?? null,
    pwaScore: scores.pwa ?? null,
  };
}

/**
 * Call Browserless /performance endpoint with timeout and error handling
 */
async function fetchBrowserlessPerformance(
  pageUrl: string,
  timeoutMs: number = BROWSERLESS_PERFORMANCE_TIMEOUT_MS,
): Promise<BrowserlessPerformanceResponse> {
  if (!isBrowserlessConfigured()) {
    throw new Error(getBrowserlessMissingConfigMessage());
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Validate URL before request to prevent SSRF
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

    const data = (await response.json()) as BrowserlessPerformanceResponse;
    return data;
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

/**
 * Monthly scheduled CWV worker: samples 5-10 pages per project and runs Lighthouse
 */
export async function processCwvScheduled(job: CwvScheduledJob) {
  const { projectId } = job.data;

  const log = jobLogger(job).child({ projectId });

  try {
    // Load project. Workers act with no user, so the ownership check is
    // bypassed explicitly and greppably via asSystem rather than implicitly.
    const project = await findProjectByIdAsSystem(
      asSystem("cwv-scheduled"),
      projectId,
    );

    if (!project) {
      // Dead-letter: a deleted project never comes back, and this runs on a
      // monthly cron -- a retrying job would outlive the project itself.
      throw missingRow(`Project ${projectId} not found`);
    }

    // Sample pages from this project
    const sampledPages = await sampleProjectPages(projectId);

    if (sampledPages.length === 0) {
      log.info("no sampled pages; skipping the monthly CWV run");
      // "skipped", not "success": there was nothing to measure. Reporting a
      // no-op as a success is what made a project with no pages
      // indistinguishable in monitoring from one whose monthly CWV run
      // actually worked. The name matches the third outcome
      // unassigned-keyword-derive already returns.
      return {
        status: "skipped",
        reason: "no-pages",
        projectId,
        pagesProcessed: 0,
        pagesFailed: 0,
        cwvRuns: [],
      };
    }

    log.debug({ pages: sampledPages.length }, "sampled pages for CWV");

    // Process each sampled page
    const cwvRunResults = [];

    for (const page of sampledPages) {
      try {
        log.debug({ pageId: page.id, url: page.url }, "running Lighthouse");

        // Call Browserless /performance endpoint
        const browserlessResponse = await fetchBrowserlessPerformance(page.url);

        // Extract metrics and scores
        const metrics = extractMetrics(browserlessResponse);
        const scores = extractLighthouseScores(browserlessResponse);

        // Upsert into cwv_runs
        const cwvRun = await insertCwvRun({
          pageId: page.id,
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

        // One line, not two: the run id and the metrics it recorded are the
        // same event, and as fields they no longer need the "LCP=..." prose.
        log.debug(
          {
            pageId: page.id,
            cwvRunCuid: cwvRun[0]?.cuid,
            lcp: metrics.lcp,
            fid: metrics.fid,
            cls: metrics.cls,
            inp: metrics.inp,
            performanceScore: scores.performanceScore,
          },
          "stored CWV run",
        );

        // Publish CwvRunEvent for this page
        await publishProjectEvent(projectId, {
          type: "cwv-run",
          timestamp: new Date().toISOString(),
          metadata: {
            page_url: page.url,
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

        cwvRunResults.push({
          pageId: page.id,
          pageUrl: page.url,
          cwvRunId: cwvRun[0]?.cuid,
          metrics,
          scores,
        });
      } catch (error) {
        log.warn({ err: error, pageId: page.id }, "CWV run failed for page");

        const errorMessage =
          error instanceof Error ? error.message : String(error);

        // Leave a trace for this page. Before this, a page that failed here
        // was dropped into the in-memory result array and nowhere else, so
        // a project whose every page fails every month wrote no `cwv_runs`
        // row ever and looked identical to a project nobody had measured.
        // The row has null metrics and is filtered out of the CWV report.
        try {
          await insertFailedCwvRun({
            pageId: page.id,
            projectId,
            errorMessage,
          });
        } catch (writeError) {
          log.error(
            { err: writeError, pageId: page.id },
            "failed to record the failed CWV run",
          );
        }

        // Continue processing other pages on error
        cwvRunResults.push({
          pageId: page.id,
          pageUrl: page.url,
          error: errorMessage,
        });
      }
    }

    // Update project's lastCwvScheduledAt timestamp
    try {
      await touchProjectUpdatedAt(projectId);

      log.debug("updated lastCwvScheduledAt");
    } catch (error) {
      log.warn({ err: error }, "failed to update lastCwvScheduledAt");
    }

    // Calculate average performance score for summary event
    const successfulRuns = cwvRunResults.filter(
      (
        r,
      ): r is (typeof cwvRunResults)[0] & {
        scores: (typeof cwvRunResults)[0]["scores"];
      } => !("error" in r) && "scores" in r,
    );
    const avgPerformanceScore =
      successfulRuns.length > 0
        ? successfulRuns.reduce(
            (sum, r) => sum + (r.scores?.performanceScore || 0),
            0,
          ) / successfulRuns.length
        : null;

    // Publish summary event after all runs complete
    await publishProjectEvent(projectId, {
      type: "cwv-scheduled-complete",
      timestamp: new Date().toISOString(),
      metadata: {
        pages_sampled: sampledPages.length,
        avg_performance_score: avgPerformanceScore,
      },
    });

    // Three outcomes, not two. `successfulRuns` is already computed above for
    // the average; the count of failures was thrown away, and "every page
    // failed" was reported as `status: "success"` — internally consistent,
    // and invisible to anything watching. `worker_task_events.summary`
    // records whatever is returned here, so this is the field a dashboard
    // can actually filter on.
    const pagesFailed = cwvRunResults.length - successfulRuns.length;
    const status =
      pagesFailed === 0
        ? "success"
        : successfulRuns.length === 0
          ? "failed"
          : "degraded";

    return {
      status,
      projectId,
      pagesProcessed: cwvRunResults.length,
      pagesFailed,
      cwvRuns: cwvRunResults,
    };
  } catch (error) {
    log.error({ err: error }, "monthly CWV run failed");

    throw toJobError(error);
  }
}
