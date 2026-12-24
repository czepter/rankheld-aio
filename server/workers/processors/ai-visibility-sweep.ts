import { sweepAiVisibility } from "#server/services/ai-visibility/sweep";
import { jobLogger } from "../lib/job-logger";

interface AiVisibilitySweepJob {
  data: unknown;
  id?: string;
}

/** Adapter: fetches the answers that are due. */
export async function processAiVisibilitySweep(job: AiVisibilitySweepJob) {
  const result = await sweepAiVisibility();
  jobLogger(job).info(result, "AI visibility sweep processed");
  return result;
}
