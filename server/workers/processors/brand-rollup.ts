import { runBrandRollup } from "#server/services/gsc/brand-rollup";
import { toJobError } from "../lib/job-failures";

type BrandRollupJob = {
  data: {
    projectId: number;
    projectGscPropertyId: number;
    startDate?: string;
    endDate?: string;
    triggeredBy?: string;
  };
};

/**
 * Fills `gsc_brand_daily` for one property: a full rebuild when the brand
 * rules changed or nothing was built yet, the synced days otherwise.
 */
export async function processBrandRollup(job: BrandRollupJob) {
  const { projectId, projectGscPropertyId, startDate, endDate } = job.data;

  try {
    return await runBrandRollup({
      projectId,
      projectGscPropertyId,
      startDate,
      endDate,
    });
  } catch (error) {
    throw toJobError(error);
  }
}
