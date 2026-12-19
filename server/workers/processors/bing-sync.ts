import { processBingJob, type BingJob } from "../lib/bing-job";

export async function processBingSync(job: BingJob) {
  return processBingJob(job);
}
