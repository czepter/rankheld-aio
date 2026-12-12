import { enqueueSerpTasks } from "#server/services/serp/enqueue";
import { toJobError } from "#server/workers/lib/job-failures";

type SerpEnqueueJob = {
  data?: {
    serpKeywordIds?: number[];
    triggeredBy?: string;
  };
};

/**
 * Adapter: unwraps the BullMQ job payload and calls the service. All logic
 * (cadence filtering, in-flight dedup, DataForSEO dispatch, serp_task_log /
 * lastEnqueuedAt writes) lives in server/services/serp/enqueue.ts — see that
 * file's doc comment.
 */
export async function processSerpEnqueue(job: SerpEnqueueJob) {
  try {
    return await enqueueSerpTasks(job.data?.serpKeywordIds);
  } catch (error) {
    // A post that may have been billed is not repeated by a job retry.
    throw toJobError(error);
  }
}
