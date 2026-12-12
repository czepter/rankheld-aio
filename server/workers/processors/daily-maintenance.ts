import {
  pruneAbandonedTokenConnections,
  pruneAllAbandonedGaConnections,
} from "#server/services/analytics/grants";
import { asSystem } from "#server/services/context";
import { pruneOldSubmissions } from "#server/services/indexnow/auto-submit";
import { runIsolatedSteps } from "#server/services/isolated-steps";
import { providerMaintenanceSteps } from "#server/services/provider/maintenance";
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
 * (RANKH-51), analytics consents nobody bound to a property (RANKH-65) and
 * IndexNow submissions older than a year. One job a day; idempotent, and a step
 * that fails does not skip the others.
 */
export async function processDailyMaintenance(job: DailyMaintenanceJob) {
  const log = jobLogger(job);
  const summary = await runIsolatedSteps({
    ...providerMaintenanceSteps(new Date()),
    deletedSerpPreviews: () => purgeOldSerpPreviews(),
    deletedGaConsents: () => pruneAllAbandonedGaConnections(),
    deletedAnalyticsTokens: () => pruneAbandonedTokenConnections(),
    deletedIndexNowSubmissions: () =>
      pruneOldSubmissions(asSystem("daily-maintenance")),
  });
  log.info(summary, "daily maintenance processed");
  return summary;
}
