import { deriveUnassignedKeywords } from "#server/services/gsc/unassigned-keyword-derive";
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

export async function processUnassignedKeywordDerive(
  job: UnassignedKeywordDeriveJob,
) {
  const { projectId, projectGscPropertyId, startDate, endDate } = job.data;

  const result = await deriveUnassignedKeywords({
    projectId,
    projectGscPropertyId,
    startDate,
    endDate,
  });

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
