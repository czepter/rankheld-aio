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

interface CwvOnDiscoveryJob {
  data: {
    pageId: number;
    pageUrl: string;
  };
}

/**
 * Extract Core Web Vitals metrics from Browserless /performance response
 * Returns standardized metrics object for storage in cwv_runs.metrics JSONB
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
 * Returns individual score columns and metrics JSONB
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
 * Validates URL before request to prevent SSRF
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
    // Validate URL before request to prevent SSRF (pins IP for TOCTOU protection)
    try {
      await validateUrl(pageUrl);
    } catch (error) {
      if (error instanceof UrlValidationError) {
        console.error(
          `[cwvOnDiscovery] URL validation failed for ${pageUrl}: ${error.message}`,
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
    console.error(`[cwvOnDiscovery] Browserless error:`, error);

    if (err.name === "AbortError") {
      throw new Error("Browserless request timeout (30s)");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function processCwvOnDiscovery(job: CwvOnDiscoveryJob) {
  const { pageId, pageUrl } = job.data;

  console.log(`[cwvOnDiscovery] Processing CWV for page ${pageId}: ${pageUrl}`);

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
    console.log(`[cwvOnDiscovery] Calling Browserless for ${pageUrl}`);
    const browserlessResponse = await fetchBrowserlessPerformance(pageUrl);

    // Extract metrics and scores
    const metrics = extractMetrics(browserlessResponse);
    const scores = extractLighthouseScores(browserlessResponse);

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

    console.log(
      `[cwvOnDiscovery] Stored CWV run ${cwvRun[0]?.cuid} for page ${pageId}`,
    );

    // Emit progress event with metrics
    console.log(
      `[cwvOnDiscovery] CWV metrics: LCP=${metrics.lcp}, FID=${metrics.fid}, CLS=${metrics.cls}, INP=${metrics.inp}, Performance=${scores.performanceScore}`,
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
    console.error(
      `[cwvOnDiscovery] Error processing CWV for page ${pageId}:`,
      error,
    );

    // Return error with details for retry logic
    if (error instanceof Error && error.message.includes("timeout")) {
      console.warn(
        `[cwvOnDiscovery] Browserless timeout - will retry with exponential backoff`,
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
        console.error(
          `[cwvOnDiscovery] Failed to record the failed run for page ${pageId}:`,
          writeError,
        );
      }

      try {
        await publishProjectEvent(
          effectiveProjectId,
          createErrorEvent(`CWV run failed for ${pageUrl}: ${errorMessage}`),
        );
      } catch (publishError) {
        console.error(
          `[cwvOnDiscovery] Failed to publish the CWV failure event:`,
          publishError,
        );
      }
    }

    throw toJobError(error);
  }
}
