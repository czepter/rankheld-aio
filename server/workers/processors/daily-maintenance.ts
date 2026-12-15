import {
  pruneAbandonedTokenConnections,
  pruneAllAbandonedGaConnections,
} from "#server/services/analytics/grants";
import { asSystem } from "#server/services/context";
import { pruneOldSubmissions } from "#server/services/indexnow/auto-submit";
import { runIsolatedSteps } from "#server/services/isolated-steps";
import { failStaleComparisons } from "#server/services/page-comparison/stale";
import { providerMaintenanceSteps } from "#server/services/provider/maintenance";
import { purgeOldSerpPreviews } from "#server/services/research/serp-preview";
import { fillRecentMissingOwnPositions } from "#server/services/serp/own-positions";
import { subtractDaysIso } from "#server/utils/date-window";
import { jobLogger } from "../lib/job-logger";

interface DailyMaintenanceJob {
  data: {
    triggeredBy?: string;
  };
}

/**
 * Housekeeping that does not belong to any one feature: expired provider cache
 * rows, old cost-ledger entries, result page previews past their 30 days
 * (RANKH-51), analytics consents nobody bound to a property (RANKH-65),
 * IndexNow submissions older than a year and the own positions of stored SERP
 * days that lack one. One job a day; idempotent, and a step that fails does not
 * skip the others.
 */
export async function processDailyMaintenance(job: DailyMaintenanceJob) {
  const log = jobLogger(job);
  const summary = await runIsolatedSteps({
    ...providerMaintenanceSteps(new Date()),
    deletedSerpPreviews: () => purgeOldSerpPreviews(),
    failedStaleComparisons: () => failStaleComparisons(),
    deletedGaConsents: () => pruneAllAbandonedGaConnections(),
    deletedAnalyticsTokens: () => pruneAbandonedTokenConnections(),
    deletedIndexNowSubmissions: () =>
      pruneOldSubmissions(asSystem("daily-maintenance")),
    // The net under the enqueue-on-tracking job: stored days of the last 120
    // days that still lack the own position of a tracked domain.
    filledSerpOwnPositions: () =>
      fillRecentMissingOwnPositions(
        subtractDaysIso(new Date().toISOString().slice(0, 10), 120),
      ),
  });
  log.info(summary, "daily maintenance processed");
  return summary;
}
