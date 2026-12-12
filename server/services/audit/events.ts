import * as pageRepo from "#server/repositories/audit-page.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";
import type { publishProjectEvent } from "#server/services/events/project-events";

export type PublishAuditEvent = typeof publishProjectEvent;

/** The progress of a run; the runs table is the record, so nothing is kept. */
export async function publishProgress(
  publish: PublishAuditEvent,
  run: AuditRunRow,
  counts: { crawled: number; queued: number },
): Promise<void> {
  const latest = await pageRepo.listLatest(run.id, 10);
  await publish(
    run.projectId,
    {
      type: "audit-run-progress",
      timestamp: new Date().toISOString(),
      metadata: {
        run_cuid: run.cuid,
        status: "running",
        pages_crawled: counts.crawled,
        pages_queued: counts.queued,
        max_pages: run.options.maxPages,
        recent_urls: latest.reverse().map((page) => ({
          url: page.url,
          crawl_result: page.crawlResult,
          status_code: page.statusCode,
        })),
      },
    },
    { persist: false },
  );
}

export async function publishFinished(
  publish: PublishAuditEvent,
  run: AuditRunRow,
): Promise<void> {
  await publish(
    run.projectId,
    {
      type: "audit-run-finished",
      timestamp: new Date().toISOString(),
      metadata: {
        run_cuid: run.cuid,
        status: run.status,
        stop_reason: run.stopReason,
        pages_crawled: run.pagesCrawled,
      },
    },
    { persist: false },
  );
}

export async function publishLighthouseProgress(
  publish: PublishAuditEvent,
  run: Pick<AuditRunRow, "projectId" | "cuid">,
  counts: { pending: number; done: number; failed: number },
): Promise<void> {
  await publish(
    run.projectId,
    {
      type: "audit-lighthouse-progress",
      timestamp: new Date().toISOString(),
      metadata: { run_cuid: run.cuid, ...counts },
    },
    { persist: false },
  );
}
