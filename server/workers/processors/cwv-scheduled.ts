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
import { validateUrl, UrlValidationError } from "../lib/url-validator";
import {
  createBrowserlessPerformancePayload,
  createBrowserlessRequest,
  getBrowserlessMissingConfigMessage,
  isBrowserlessConfigured,
} from "../lib/browserless";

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
  timeoutMs: number = 30000,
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
        console.error(
          `[cwvScheduled] URL validation failed for ${pageUrl}: ${error.message}`,
        );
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
    console.error(`[cwvScheduled] Browserless error:`, error);

    if (err.name === "AbortError") {
      throw new Error("Browserless request timeout (30s)");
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

  console.log(`[cwvScheduled] Processing monthly CWV for project ${projectId}`);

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
      console.log(`[cwvScheduled] No pages found for project ${projectId}`);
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

    console.log(
      `[cwvScheduled] Sampled ${sampledPages.length} pages for project ${projectId}`,
    );

    // Process each sampled page
    const cwvRunResults = [];

    for (const page of sampledPages) {
      try {
        console.log(
          `[cwvScheduled] Running Lighthouse for page ${page.id}: ${page.url}`,
        );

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

        console.log(
          `[cwvScheduled] Stored CWV run ${cwvRun[0]?.cuid} for page ${page.id}`,
        );

        // Emit progress event
        console.log(
          `[cwvScheduled] CWV metrics: LCP=${metrics.lcp}, FID=${metrics.fid}, CLS=${metrics.cls}, INP=${metrics.inp}, Performance=${scores.performanceScore}`,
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
        console.error(
          `[cwvScheduled] Error processing page ${page.id}:`,
          error,
        );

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
          console.error(
            `[cwvScheduled] Failed to record the failed run for page ${page.id}:`,
            writeError,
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

      console.log(
        `[cwvScheduled] Updated project ${projectId} lastCwvScheduledAt`,
      );
    } catch (error) {
      console.error(
        `[cwvScheduled] Failed to update project timestamp:`,
        error,
      );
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
    console.error(
      `[cwvScheduled] Error processing monthly CWV for project ${projectId}:`,
      error,
    );

    throw toJobError(error);
  }
}
