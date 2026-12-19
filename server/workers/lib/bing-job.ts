import { randomUUID } from "node:crypto";

import { UnrecoverableError } from "bullmq";

import { getRedis } from "#server/infra/redis";
import {
  BingClientError,
  isBingReauthError,
  isPermanentBingError,
} from "#server/services/bing/errors";
import { runBingSyncJob } from "#server/services/bing/sync-job";
import {
  createErrorEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";
import type { BingSyncTriggerKind } from "#server/utils/bing-sync";
import { jobLogger } from "./job-logger";
import { notifyBingAuthExpired } from "./bing-auth-expired-notification";

/** Deletes the lock only while it still holds this job's token. */
const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`;

/** Longer than a sync takes; a crashed worker frees the site after this. */
const LOCK_TTL_SECONDS = 1800;

export async function releaseBingLock(lockKey: string, token: string) {
  await getRedis().eval(RELEASE_LOCK_SCRIPT, 1, lockKey, token);
}

export interface BingJob {
  data: {
    projectId: number;
    siteId: number;
    trigger?: BingSyncTriggerKind;
  };
  id?: string;
}

/**
 * The processor body of `bing-sync`: a Redis lock per site, the service call,
 * and the error classes. An expired grant mails the owner and stops; a rate
 * limit is thrown as `RATE_LIMIT: ...` so BullMQ retries with backoff; other
 * permanent errors stop; the rest is retried.
 */
export async function processBingJob(job: BingJob) {
  const { projectId, siteId } = job.data;
  const trigger: BingSyncTriggerKind = job.data.trigger ?? "scheduled";
  const log = jobLogger(job).child({ siteId, projectId, trigger });
  const lockKey = `bing-sync-lock:${siteId}`;
  // A token of its own: a lock that expired and was taken by another job must
  // not be deleted by this one when it finally finishes.
  const lockToken = `${job.id ?? "job"}:${randomUUID()}`;
  let holdsLock = false;

  try {
    const acquired = await getRedis().set(
      lockKey,
      lockToken,
      "EX",
      LOCK_TTL_SECONDS,
      "NX",
    );
    holdsLock = Boolean(acquired);
    if (!acquired) {
      log.info("another Bing sync holds the lock; skipping");
      return { status: "skipped", reason: "lock_exists" };
    }

    const outcome = await runBingSyncJob(
      trigger,
      { projectId, siteId },
      { bullJobId: job.id },
    );
    if (outcome.status === "skipped") {
      log.info({ reason: outcome.reason }, "bing sync skipped");
      return outcome;
    }
    log.info(
      { status: outcome.result.status, rows: outcome.result.rowsWritten },
      "bing sync completed",
    );
    return { status: "completed" };
  } catch (error) {
    if (isBingReauthError(error)) {
      const message =
        "Bing authorization expired or was revoked. Reconnect Bing.";
      await publishProjectEvent(projectId, createErrorEvent(message));
      await notifyBingAuthExpired({ projectId, siteId, trigger });
      throw new UnrecoverableError(message);
    }

    if (error instanceof BingClientError) {
      log.error({ err: error, code: error.code }, "bing client error");
      await publishProjectEvent(
        projectId,
        createErrorEvent(`Bing error (${error.code})`),
      );
      // A missing site or permission, a rejected request: retrying never
      // resolves it.
      if (isPermanentBingError(error)) {
        throw new UnrecoverableError(error.message);
      }
      if (error.code === "RATE_LIMIT") {
        throw new Error(`RATE_LIMIT: ${error.message}`, { cause: error });
      }
      throw error;
    }

    log.error({ err: error }, "bing sync failed");
    await publishProjectEvent(
      projectId,
      createErrorEvent(
        `Bing sync failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      ),
    );
    throw error;
  } finally {
    if (holdsLock) await releaseBingLock(lockKey, lockToken);
  }
}
