import { pruneAllAbandonedGaConnections } from "#server/services/analytics/grants";
import { runDailyMaintenance } from "#server/services/provider/maintenance";
import { purgeOldSerpPreviews } from "#server/services/research/serp-preview";
import { jobLogger } from "../lib/job-logger";

interface DailyMaintenanceJob {
  data: {
    triggeredBy?: string;
  };
}

/**
 * Housekeeping that does not belong to any one feature: expired provider cache
 * rows, old cost-ledger entries, result page previews past their 30 days
 * (RANKH-51) and analytics consents nobody bound to a property (RANKH-65). One
 * job a day; idempotent.
 */
export async function processDailyMaintenance(job: DailyMaintenanceJob) {
  const log = jobLogger(job);
  const summary = {
    ...(await runDailyMaintenance()),
    deletedSerpPreviews: await purgeOldSerpPreviews(),
    deletedGaConsents: await pruneAllAbandonedGaConnections(),
  };
  log.info(summary, "daily maintenance processed");
  return summary;
}
