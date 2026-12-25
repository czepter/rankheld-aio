import * as accountDeletionRepo from "#server/repositories/account-deletion.repo";
import { queues } from "#server/workers/queues";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("accountDeletion");

/** A deletion nothing has touched for this long is picked up again. */
export const ACCOUNT_DELETION_STALE_MS = 10 * 60 * 1000;

/**
 * One job per account. A finished or failed job keeps its id in Redis and would
 * swallow the next add, so it is removed first; a waiting retry starts now.
 */
export async function enqueueAccountDeletion(userId: string): Promise<void> {
  // BullMQ job ids must not contain ":".
  const jobId = `account-delete-${userId}`;
  const existing = await queues.accountDelete.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === "failed" || state === "completed") await existing.remove();
    else if (state === "delayed") await existing.promote();
  }
  await queues.accountDelete.add("delete", { userId }, { jobId });
}

/** The sweep behind the cron: an aborted deletion resumes on its own. */
export async function enqueueStaleAccountDeletions(
  now: Date = new Date(),
): Promise<number> {
  const userIds = await accountDeletionRepo.listStaleUserIds(
    new Date(now.getTime() - ACCOUNT_DELETION_STALE_MS),
  );
  for (const userId of userIds) {
    try {
      await enqueueAccountDeletion(userId);
    } catch (error) {
      log.error({ err: error, userId }, "could not queue an account deletion");
    }
  }
  return userIds.length;
}
