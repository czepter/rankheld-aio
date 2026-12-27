import { asSystem } from "#server/services/context";
import {
  sampleProjectPages,
  touchProjectUpdatedAt,
} from "#server/services/cwv/scheduled";
import { recordCwvRun, recordFailedCwvRun } from "#server/services/cwv/runs";
import { findProjectByIdAsSystem } from "#server/services/projects/access";
import { enqueueProjectRecommendations } from "#server/services/recommendations/enqueue";
import { publishProjectEvent } from "#server/services/events/project-events";
import { missingRow, toJobError } from "../lib/job-failures";
import { componentLogger } from "#server/infra/logger";
import { jobLogger } from "../lib/job-logger";

import { isBrowserlessConfigured } from "../lib/browserless";
import {
  durationOf,
  eventMetrics,
  measureUrl,
  type CwvMeasurement,
} from "../lib/cwv-measure";
/** Module-level for the Browserless helper; rebound per job in the processor. */
const log = componentLogger("cwvScheduled");

interface CwvScheduledJob {
  data: {
    projectId: number;
    triggeredBy: string;
  };
}

/**
 * Lighthouse run for one page. The client checks the URL before the browser
 * sees it.
 */
async function measure(pageUrl: string) {
  try {
    return await measureUrl(pageUrl, "mobile");
  } catch (error) {
    log.warn({ err: error, pageUrl }, "Lighthouse run failed");
    throw error;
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

    if (!project.cwvEnabled) {
      log.info("CWV disabled for project; skipping the monthly CWV run");
      return {
        status: "skipped",
        reason: "cwv-disabled",
        projectId,
        pagesProcessed: 0,
        pagesFailed: 0,
        cwvRuns: [],
      };
    }

    if (!isBrowserlessConfigured()) {
      log.info("Browserless is not configured; skipping the monthly CWV run");
      return {
        status: "skipped",
        reason: "browserless-not-configured",
        projectId,
        pagesProcessed: 0,
        pagesFailed: 0,
        cwvRuns: [],
      };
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
    const cwvRunResults: Array<
      | {
          pageId: number;
          pageUrl: string;
          cwvRunId: string;
          metrics: CwvMeasurement["metrics"];
          scores: CwvMeasurement["scores"];
        }
      | {
          pageId: number;
          pageUrl: string;
          error: string;
        }
    > = [];

    for (const page of sampledPages) {
      try {
        log.debug({ pageId: page.id, url: page.url }, "running Lighthouse");

        const measurement = await measure(page.url);
        const { metrics, scores } = measurement;

        const cwvRun = await recordCwvRun({
          pageId: page.id,
          projectId,
          device: "mobile",
          metrics,
          scores,
          failedAudits: measurement.failedAudits,
          lighthouseVersion: measurement.lighthouseVersion,
          runDurationMs: measurement.durationMs,
        });

        // One line, not two: the run id and the metrics it recorded are the
        // same event, and as fields they no longer need the "LCP=..." prose.
        log.debug(
          {
            pageId: page.id,
            cwvRunCuid: cwvRun.cuid,
            lcp: metrics.lcp,
            fid: metrics.fid,
            cls: metrics.cls,
            tbt: metrics.tbt,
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
            device: "mobile",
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

        cwvRunResults.push({
          pageId: page.id,
          pageUrl: page.url,
          cwvRunId: cwvRun.cuid,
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
          await recordFailedCwvRun({
            pageId: page.id,
            projectId,
            device: "mobile",
            errorMessage,
            runDurationMs: durationOf(error),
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
      (r): r is Extract<(typeof cwvRunResults)[number], { scores: unknown }> =>
        !("error" in r) && "scores" in r,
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

    // The new measurements may tick the Core Web Vitals steps of "Maßnahmen".
    await enqueueProjectRecommendations(projectId, "cwv-scheduled");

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
