import {
  listDueBacklinkArchives,
  runBacklinkArchiveFor,
} from "#server/services/backlinks/archive-job";
import { utcDayOf } from "~~/shared/utils/backlink-archive";
import { queues } from "../queues";
import { jobLogger } from "../lib/job-logger";

interface BacklinkArchiveJob {
  data: {
    triggeredBy?: string;
    /** Set on a project job; absent on the cron's fan-out job. */
    projectCuid?: string;
    projectId?: number;
  };
}

/**
 * The backlink archive queue carries two kinds of job (RANKH-54).
 *
 * Without `projectCuid` it is the fan-out of the daily cron: it enqueues one job
 * per project that is due. With one, it records that project's scheduled
 * snapshot, which sends at most one paid request and is added with
 * `attempts: 1`: a request that may have been billed is never sent again by a
 * retry. The fan-out may retry; the job ids and the claim row make that safe.
 */
export async function processBacklinkArchive(job: BacklinkArchiveJob) {
  const log = jobLogger(job);
  if (job.data.projectCuid) {
    const result = await runBacklinkArchiveFor(job.data.projectCuid);
    log.info(result, "backlink archive snapshot processed");
    return result;
  }
  const due = await listDueBacklinkArchives();
  const day = utcDayOf(new Date());
  for (const project of due) {
    // One job per project and day: a second fan-out of the day adds nothing.
    await queues.backlinkArchive.add(
      `backlink-archive-${project.id}-${day}`,
      {
        triggeredBy: "backlink-archive-fanout",
        projectCuid: project.cuid,
        projectId: project.id,
      },
      // No retry: the job sends a paid request that may have been billed.
      { jobId: `backlink-archive-${project.id}-${day}`, attempts: 1 },
    );
  }
  const summary = { due: due.length };
  log.info(summary, "backlink archive fan-out processed");
  return summary;
}
