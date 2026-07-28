import { db } from "#server/db";
import { cwvRuns, pages, projects } from "#server/db/schema.postgres";
import { desc, eq } from "drizzle-orm";
import { validateUrl, UrlValidationError } from "../lib/url-validator";
import { publishProjectEvent } from "#server/utils/events";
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
 * Sample 5-10 representative pages from a project
 * Orders by most recent GSC activity (via lastSeenDate) to get relevant pages
 */
async function sampleProjectPages(
  projectId: number,
  sampleSize: number = 5,
): Promise<Array<{ id: number; url: string }>> {
  try {
    const sampledPages = await db
      .select({ id: pages.id, url: pages.url })
      .from(pages)
      .where(eq(pages.projectId, projectId))
      .orderBy(desc(pages.lastSeenDate))
      .limit(sampleSize);

    return sampledPages;
  } catch (error) {
    console.error(
      `[cwvScheduled] Error sampling pages for project ${projectId}:`,
      error,
    );
    throw error;
  }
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
    // Load project
    const project = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
    });

    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }

    // Sample pages from this project
    const sampledPages = await sampleProjectPages(projectId, 5);

    if (sampledPages.length === 0) {
      console.log(`[cwvScheduled] No pages found for project ${projectId}`);
      return {
        status: "success",
        projectId,
        pagesProcessed: 0,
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
        const cwvRun = await db
          .insert(cwvRuns)
          .values({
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
          })
          .returning();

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

        // Continue processing other pages on error
        cwvRunResults.push({
          pageId: page.id,
          pageUrl: page.url,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // Update project's lastCwvScheduledAt timestamp
    try {
      await db
        .update(projects)
        .set({ updatedAt: new Date() })
        .where(eq(projects.id, projectId));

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

    return {
      status: "success",
      projectId,
      pagesProcessed: cwvRunResults.length,
      cwvRuns: cwvRunResults,
    };
  } catch (error) {
    console.error(
      `[cwvScheduled] Error processing monthly CWV for project ${projectId}:`,
      error,
    );

    throw error;
  }
}
