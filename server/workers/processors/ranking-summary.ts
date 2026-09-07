import { runRankingSummaries } from "#server/services/notifications/ranking-summary";
import { jobLogger } from "../lib/job-logger";

interface RankingSummaryJob {
  data: {
    /** UTC day the report's week is derived from. Defaults to the job's own day. */
    today?: string;
    triggeredBy?: string;
  };
}

/**
 * Mails every project's weekly ranking report.
 *
 * One fan-out job, like onpage-rollup: the per-project work is a few indexed
 * reads and one SMTP send, and the per-week dedupe key makes a BullMQ retry
 * safe — a retry re-walks the projects and skips the ones already mailed.
 */
export async function processRankingSummary(job: RankingSummaryJob) {
  const log = jobLogger(job);
  const summary = await runRankingSummaries({ today: job.data.today });
  log.info(summary, "weekly ranking summaries processed");
  return summary;
}
