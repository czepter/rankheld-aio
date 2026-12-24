import {
  fanOutAiVisibilityRuns,
  runAiVisibility,
} from "#server/services/ai-visibility/run";
import { jobLogger } from "../lib/job-logger";

interface AiVisibilityRunJob {
  data: unknown;
  id?: string;
}

interface AiVisibilityRunData {
  /** Set on a project job; absent on the cron's fan-out job. */
  projectCuid?: string;
  trigger?: "weekly" | "initial";
}

/**
 * Without `projectCuid` the fan-out of the weekly cron, with one the run of
 * that project's week. A run is paid work and is never retried.
 */
export async function processAiVisibilityRun(job: AiVisibilityRunJob) {
  const log = jobLogger(job);
  const { projectCuid, trigger } = job.data as AiVisibilityRunData;
  const result = projectCuid
    ? await runAiVisibility(projectCuid, trigger ?? "weekly")
    : await fanOutAiVisibilityRuns();
  log.info(result, "AI visibility run processed");
  return result;
}
