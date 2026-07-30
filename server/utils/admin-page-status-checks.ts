import type { Queue } from "bullmq";
import { queues } from "#server/workers/queues";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";

export type AdminPageStatusCheckPage = {
  id: number;
  projectId: number;
};

type PageStatusCheckQueue = Pick<Queue, "add">;
type RecordAuditEvent = typeof recordWorkerTaskEvent;

export async function enqueueAdminPageStatusChecks(
  pages: AdminPageStatusCheckPage[],
  queue: PageStatusCheckQueue = queues.pageStatusCheck,
  recordAuditEvent: RecordAuditEvent = recordWorkerTaskEvent,
) {
  for (const page of pages) {
    const jobId = `page-status-check-${page.id}`;

    // Retry and retention come from the page-status-check queue's
    // defaultJobOptions (server/workers/queues.ts).
    await queue.add(jobId, { pageId: page.id, projectId: page.projectId });
    await recordAuditEvent({
      source: "admin",
      eventType: "queued",
      taskName: "page-status-check",
      queueName: "page-status-check",
      jobId,
      triggeredBy: "admin",
      projectId: page.projectId,
      pageId: page.id,
      status: "pending",
    });
  }

  return { queuedPages: pages.length };
}
