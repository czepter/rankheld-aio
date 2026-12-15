import { runAudit, type RenderPage } from "#server/services/audit/crawler";
import { RENDER_TIMEOUT_MS } from "#server/services/audit/limits";
import { planAuditLighthouse } from "#server/services/audit/lighthouse";
import { componentLogger } from "#server/infra/logger";
import { enqueueProjectRecommendations } from "#server/services/recommendations/enqueue";
import { jobLogger } from "../lib/job-logger";
import { isBrowserlessConfigured, renderContent } from "../lib/browserless";

const log = componentLogger("siteAudit");

const render: RenderPage = (url, options) =>
  renderContent(url, { ...options, timeoutMs: RENDER_TIMEOUT_MS });

export async function processSiteAudit(job: {
  data: unknown;
  id?: string;
}): Promise<{ status: string | null; stopReason: string | null }> {
  const { runId, projectId } = job.data as { runId: number; projectId: number };
  const jobLog = jobLogger(job).child({ runId });

  const run = await runAudit(runId, {
    render: isBrowserlessConfigured() ? render : undefined,
  });
  jobLog.info(
    { status: run?.status, stopReason: run?.stopReason },
    "audit run left",
  );
  // The run is over and says so; its Lighthouse measurements follow on a
  // queue of their own and report through `summary.lighthouse`.
  if (run?.status === "completed" && run.options.lighthouse === "auto") {
    try {
      const planned = await planAuditLighthouse(
        run,
        undefined,
        isBrowserlessConfigured(),
      );
      jobLog.info(planned, "audit Lighthouse measurements queued");
    } catch (error) {
      // The audit itself is done; a missing measurement is not its failure.
      log.error({ err: error, runId }, "queueing the Lighthouse runs failed");
    }
  }
  // New findings may tick steps of "Maßnahmen" or open new ones.
  if (run?.status === "completed") {
    await enqueueProjectRecommendations(projectId, "audit-completed");
  }
  return {
    status: run?.status ?? null,
    stopReason: run?.stopReason ?? null,
  };
}
