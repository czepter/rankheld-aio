import type { Queue } from "bullmq";
import { queues } from "#server/workers/queues";

export type AdminPageStatusCheckPage = {
  id: number;
  projectId: number;
};

type PageStatusCheckQueue = Pick<Queue, "add">;

const pageStatusCheckJobOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 2000 },
  removeOnComplete: true,
} as const;

export async function enqueueAdminPageStatusChecks(
  pages: AdminPageStatusCheckPage[],
  queue: PageStatusCheckQueue = queues.pageStatusCheck,
) {
  for (const page of pages) {
    await queue.add(
      `page-status-check-${page.id}`,
      { pageId: page.id, projectId: page.projectId },
      pageStatusCheckJobOptions,
    );
  }

  return { queuedPages: pages.length };
}
