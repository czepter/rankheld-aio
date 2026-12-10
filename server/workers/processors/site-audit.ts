import { runAudit, type RenderPage } from "#server/services/audit/crawler";
import { RENDER_TIMEOUT_MS } from "#server/services/audit/limits";
import { enqueueProjectRecommendations } from "#server/services/recommendations/enqueue";
import { jobLogger } from "../lib/job-logger";
import { isBrowserlessConfigured, renderContent } from "../lib/browserless";

const render: RenderPage = (url, options) =>
  renderContent(url, { ...options, timeoutMs: RENDER_TIMEOUT_MS });

export async function processSiteAudit(job: {
  data: unknown;
  id?: string;
}): Promise<{ status: string | null; stopReason: string | null }> {
  const { runId, projectId } = job.data as { runId: number; projectId: number };
  const log = jobLogger(job).child({ runId });

  const run = await runAudit(runId, {
    render: isBrowserlessConfigured() ? render : undefined,
  });
  log.info(
    { status: run?.status, stopReason: run?.stopReason },
    "audit run left",
  );
  // New findings may tick steps of "Maßnahmen" or open new ones.
  if (run?.status === "completed") {
    await enqueueProjectRecommendations(projectId, "audit-completed");
  }
  return {
    status: run?.status ?? null,
    stopReason: run?.stopReason ?? null,
  };
}
