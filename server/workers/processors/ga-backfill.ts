import { processGaJob, type GaJob } from "../lib/ga-job";

export async function processGaBackfill(job: GaJob) {
  return processGaJob("backfill", job);
}
