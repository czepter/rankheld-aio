import { runAudit, type RenderPage } from "#server/services/audit/crawler";
import { RENDER_TIMEOUT_MS } from "#server/services/audit/limits";
import { jobLogger } from "../lib/job-logger";
import { isBrowserlessConfigured, renderContent } from "../lib/browserless";

const render: RenderPage = (url, options) =>
  renderContent(url, { ...options, timeoutMs: RENDER_TIMEOUT_MS });

export async function processSiteAudit(job: {
  data: unknown;
  id?: string;
}): Promise<{ status: string | null; stopReason: string | null }> {
  const { runId } = job.data as { runId: number; projectId: number };
  const log = jobLogger(job).child({ runId });

  const run = await runAudit(runId, {
    render: isBrowserlessConfigured() ? render : undefined,
  });
  log.info(
    { status: run?.status, stopReason: run?.stopReason },
    "audit run left",
  );
  return {
    status: run?.status ?? null,
    stopReason: run?.stopReason ?? null,
  };
}
