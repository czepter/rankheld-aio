import { enqueueSerpTasks } from "#server/services/serp/enqueue";
import { toJobError } from "#server/workers/lib/job-failures";

type SerpEnqueueJob = {
  data?: {
    serpKeywordIds?: number[];
    triggeredBy?: string;
    /** How many follow-ups led to this job (see services/serp/follow-up.ts). */
    followUp?: number;
    /** On a follow-up: its first run was asked for by id. */
    requested?: boolean;
    /** Set only on first-measurement jobs so already-measured-today units are skipped. */
    firstMeasurementForProjectId?: number;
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
    return await enqueueSerpTasks(job.data?.serpKeywordIds, {
      followUp: job.data?.followUp,
      requested: job.data?.requested,
      firstMeasurementForProjectId: job.data?.firstMeasurementForProjectId,
    });
  } catch (error) {
    // A batch that got no answer is handled inside the service (booked,
    // stamped, the rest deferred), so what reaches here is a failure the retry
    // can legitimately try again, or one it must not repeat.
    throw toJobError(error);
  }
}
