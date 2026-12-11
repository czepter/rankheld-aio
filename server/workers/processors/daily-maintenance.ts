import { runDailyMaintenance } from "#server/services/provider/maintenance";
import { jobLogger } from "../lib/job-logger";

interface DailyMaintenanceJob {
  data: {
    triggeredBy?: string;
  };
}

/**
 * Housekeeping that does not belong to any one feature: expired provider cache
 * rows and old cost-ledger entries. One job a day; idempotent.
 */
export async function processDailyMaintenance(job: DailyMaintenanceJob) {
  const log = jobLogger(job);
  const summary = await runDailyMaintenance();
  log.info(summary, "daily maintenance processed");
  return summary;
}
