import { runRankingAlerts } from "#server/services/notifications/ranking-alerts";
import { jobLogger } from "../lib/job-logger";

interface RankingAlertsJob {
  data: {
    triggeredBy?: string;
  };
}

/**
 * Mails every project's ranking alerts from last night's SERP run.
 *
 * Scheduled after daily-serp-tracking rather than hooked onto its completion:
 * the SERP results arrive by provider postback (see serp-reconcile), so there
 * is no single "the run finished" moment to hang this on.
 */
export async function processRankingAlerts(job: RankingAlertsJob) {
  const log = jobLogger(job);
  const summary = await runRankingAlerts();
  log.info(summary, "ranking alerts processed");
  return summary;
}
