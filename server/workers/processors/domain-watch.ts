import {
  listDueDomainWatches,
  runDomainWatchFor,
} from "#server/services/domain-metrics/watch";
import { utcDayOf } from "~~/shared/utils/backlink-archive";
import { queues } from "../queues";
import { jobLogger } from "../lib/job-logger";

interface DomainWatchJob {
  data: {
    triggeredBy?: string;
    /** Set on a project job; absent on the cron's fan-out job. */
    projectCuid?: string;
    projectId?: number;
  };
}

/**
 * Without `projectCuid` the fan-out of the daily cron, with one the reading of
 * that project's domain. A reading is paid work and is never retried.
 */
export async function processDomainWatch(job: DomainWatchJob) {
  const log = jobLogger(job);
  if (job.data.projectCuid) {
    const result = await runDomainWatchFor(job.data.projectCuid);
    log.info(result, "domain watch processed");
    return result;
  }
  const due = await listDueDomainWatches();
  const day = utcDayOf(new Date());
  for (const project of due) {
    const jobId = `domain-watch-${project.id}-${day}`;
    await queues.domainWatch.add(
      jobId,
      {
        triggeredBy: "domain-watch-fanout",
        projectCuid: project.cuid,
        projectId: project.id,
      },
      { jobId, attempts: 1 },
    );
  }
  const summary = { due: due.length };
  log.info(summary, "domain watch fan-out processed");
  return summary;
}
