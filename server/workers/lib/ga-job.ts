import { randomUUID } from "node:crypto";

import { UnrecoverableError } from "bullmq";

import { getRedis } from "#server/infra/redis";
import { loadAnalyticsAuthExpiredContext } from "#server/services/analytics/auth-expired-notification";
import {
  analyticsSourceName,
  runAnalyticsSyncJob,
  type GaJobKind,
} from "#server/services/analytics/jobs";
import {
  AnalyticsClientError,
  isAnalyticsReauthError,
  isPermanentAnalyticsError,
} from "#server/services/analytics/providers/errors";
import {
  createErrorEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";
import { jobLogger } from "./job-logger";
import { notifyGaAuthExpired } from "./ga-auth-expired-notification";

/** Deletes the lock only while it still holds this job's token. */
const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`;

export async function releaseGaLock(lockKey: string, token: string) {
  await getRedis().eval(RELEASE_LOCK_SCRIPT, 1, lockKey, token);
}

export interface GaJob {
  data: {
    analyticsSourceId?: number;
    /** The id under its old name, in jobs queued before the rename. */
    projectGaPropertyId?: number;
    projectId: number;
    triggeredBy?: string;
  };
  id: string;
}

/**
 * The shared processor body of `ga-backfill` and `ga-incremental`: a Redis
 * lock per property, the service call, and the error classes (expired
 * authorization: mail and stop; rate limit and quota: retry with backoff).
 */
export async function processGaJob(kind: GaJobKind, job: GaJob) {
  const { projectId } = job.data;
  // The fallback can go one release after the rename.
  const analyticsSourceId = (job.data.analyticsSourceId ??
    job.data.projectGaPropertyId)!;
  const log = jobLogger(job).child({ analyticsSourceId, projectId, kind });
  const lockKey = `ga-sync-lock:${analyticsSourceId}`;
  // A token of its own: a lock that expired and was taken by another job must
  // not be deleted by this one when it finally finishes.
  const lockToken = `${job.id}:${randomUUID()}`;
  let holdsLock = false;

  try {
    // Backfill and nightly run of one property must not overlap.
    const acquired = await getRedis().set(lockKey, lockToken, "NX", "EX", 1800);
    holdsLock = Boolean(acquired);
    if (!acquired) {
      log.info("another analytics sync holds the lock; skipping");
      return { status: "skipped", reason: "lock_exists" };
    }

    const outcome = await runAnalyticsSyncJob(kind, {
      analyticsSourceId,
      projectId,
    });
    if (outcome.status === "skipped") {
      log.info({ reason: outcome.reason }, "analytics sync skipped");
      return outcome;
    }
    log.info(
      {
        dailyRows: outcome.result.dailyRows,
        landingPageRows: outcome.result.landingPageRows,
      },
      "analytics sync completed",
    );
    return { status: "completed" };
  } catch (error) {
    if (isAnalyticsReauthError(error)) {
      const name = await analyticsSourceName(analyticsSourceId);
      // Members read this message: it asks for a reconnect only where the
      // owner may do one.
      const context = await loadAnalyticsAuthExpiredContext({
        projectId,
        analyticsSourceId,
      }).catch(() => null);
      const message = `${name} authorization expired or was revoked.${
        context && !context.ownerMayConnect ? "" : ` Reconnect ${name}.`
      }`;
      await publishProjectEvent(projectId, createErrorEvent(message));
      await notifyGaAuthExpired({
        projectId,
        analyticsSourceId,
        trigger: kind === "backfill" ? "ga-backfill" : "ga-incremental",
      });
      throw new UnrecoverableError(message);
    }

    if (error instanceof AnalyticsClientError) {
      log.error({ err: error, code: error.code }, "analytics client error");
      await publishProjectEvent(
        projectId,
        createErrorEvent(`Analytics error (${error.code}): ${error.message}`),
      );
      // A missing site or permission, a plan or address problem: retrying
      // never resolves it.
      if (isPermanentAnalyticsError(error.code)) {
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }

    log.error({ err: error }, "analytics sync failed");
    await publishProjectEvent(
      projectId,
      createErrorEvent(
        `Analytics sync failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      ),
    );
    throw error;
  } finally {
    if (holdsLock) await releaseGaLock(lockKey, lockToken);
  }
}
