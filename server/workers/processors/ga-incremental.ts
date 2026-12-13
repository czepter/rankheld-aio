import { processGaJob, type GaJob } from "../lib/ga-job";

export async function processGaIncremental(job: GaJob) {
  return processGaJob("incremental", job);
}
