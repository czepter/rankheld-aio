import { runOnpageRollup } from "#server/services/pages/onpage-rollup";
import { jobLogger } from "../lib/job-logger";

interface OnpageRollupJob {
  data: {
    /** ISO date the row is written for. Defaults to the job's own UTC day. */
    validForDate?: string;
    triggeredBy?: string;
  };
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * Writes one `onpage_daily` row per project.
 *
 * A single fan-out job rather than a per-project one: the work is a handful of
 * indexed reads per project and an upsert, and keeping it in one job means the
 * whole day either lands or fails visibly, instead of leaving a partial series
 * that the chart would render as a dip.
 */
export async function processOnpageRollup(job: OnpageRollupJob) {
  const validForDate = job.data.validForDate ?? todayIso();
  const log = jobLogger(job).child({ validForDate });

  const written = await runOnpageRollup(validForDate);

  log.info({ written }, "onpage rollup written");

  return { validForDate, written };
}
