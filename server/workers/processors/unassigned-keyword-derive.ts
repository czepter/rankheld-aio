import { deriveUnassignedKeywords } from "#server/services/gsc/unassigned-keyword-derive";
import { toJobError } from "../lib/job-failures";
import { queues } from "../queues";

type UnassignedKeywordDeriveJob = {
  data: {
    projectId: number;
    projectGscPropertyId?: number;
    startDate?: string;
    endDate?: string;
    triggeredBy?: string;
  };
};

/**
 * This processor is the one that already had the third outcome the rest of
 * the worker layer lacks: `deriveUnassignedKeywords` returns
 * `status: "skipped"` with a reason when a project has no GSC properties,
 * instead of counting a no-op as either success or failure. It is the model
 * the other processors' silent-drop paths should converge on.
 *
 * It has no not-found branch of its own — it derives from whatever properties
 * exist and skips when there are none — so the only classification it needs
 * is the shared one, for anything a service below it decides is a client-side
 * error.
 */
export async function processUnassignedKeywordDerive(
  job: UnassignedKeywordDeriveJob,
) {
  const { projectId, projectGscPropertyId, startDate, endDate } = job.data;

  let result;
  try {
    result = await deriveUnassignedKeywords({
      projectId,
      projectGscPropertyId,
      startDate,
      endDate,
    });
  } catch (error) {
    throw toJobError(error);
  }

  if (result.status === "skipped") {
    return result;
  }

  await queues.t2Derive.add(
    `t2-derive-unassigned-${projectId}-${Date.now()}`,
    {
      projectId,
      triggeredBy: "unassigned-keyword-derive",
    },
    {
      attempts: 3,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: true,
    },
  );

  return result;
}
