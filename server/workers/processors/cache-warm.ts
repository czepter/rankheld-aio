import {
  loadLatestProjectSnapshots,
  loadTopPages,
  loadTopQueries,
} from "#server/services/cache/warm-payload";
import { findProjectByIdAsSystem } from "#server/services/projects/access";
import { asSystem } from "#server/services/context";
import { publishProjectEvent } from "#server/services/events/project-events";
import { missingRow, toJobError } from "../lib/job-failures";
import { jobLogger } from "../lib/job-logger";
import { getRedis } from "#server/infra/redis";

interface CacheWarmJob {
  data: {
    projectId: number;
    triggeredBy?: string;
  };
}

const CACHE_TTL_SECONDS = 86400; // 24 hours

/**
 * Main cache warming processor
 * Pre-populates Redis with dashboard data after T2 derivation
 */
export async function processCacheWarm(job: CacheWarmJob) {
  const { projectId } = job.data;

  const log = jobLogger(job).child({ projectId });

  try {
    // Load project. Workers act with no user, so the ownership check is
    // bypassed explicitly and greppably via asSystem rather than implicitly.
    const project = await findProjectByIdAsSystem(
      asSystem("cache-warm"),
      projectId,
    );

    if (!project) {
      // Dead-letter: a deleted project never comes back.
      throw missingRow(`Project ${projectId} not found`);
    }

    // Prepare cache keys and values
    const cacheOps: Record<string, string> = {};

    // Step 1: Cache project snapshots
    log.debug({ step: "project-snapshots" }, "warming cache");
    const projectSnaps = await loadLatestProjectSnapshots(projectId);

    if (projectSnaps.length > 0) {
      const key = `projects:${projectId}:snapshots`;
      cacheOps[key] = JSON.stringify(projectSnaps);
    }

    // Emit progress event
    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "cache-warm-snapshots",
        percent_complete: 30,
        eta_seconds: 20,
      },
    });

    // Step 2: Cache top 10 queries
    log.debug({ step: "top-queries" }, "warming cache");
    const topQueries = await loadTopQueries(projectId, new Date());

    if (topQueries.length > 0) {
      const key = `projects:${projectId}:queries`;
      cacheOps[key] = JSON.stringify(topQueries);
    }

    // Emit progress event
    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "cache-warm-queries",
        percent_complete: 65,
        eta_seconds: 10,
      },
    });

    // Step 3: Cache top 10 pages
    log.debug({ step: "top-pages" }, "warming cache");
    const topPages = await loadTopPages(projectId, new Date());

    if (topPages.length > 0) {
      const key = `projects:${projectId}:pages`;
      cacheOps[key] = JSON.stringify(topPages);
    }

    // Step 4: Write all cache entries in batch using MSET
    log.debug({ step: "write" }, "warming cache");
    const cacheKeys = Object.keys(cacheOps);

    if (cacheKeys.length > 0) {
      // Build MSET arguments: [key1, value1, key2, value2, ...]
      const msetArgs: (string | number)[] = [];
      for (const key of cacheKeys) {
        const value = cacheOps[key];
        if (value !== undefined) {
          msetArgs.push(key);
          msetArgs.push(value);
        }
      }

      // Use MSET to set all keys at once
      await getRedis().mset(...msetArgs);

      // Set expiration for each key
      for (const key of cacheKeys) {
        await getRedis().expire(key, CACHE_TTL_SECONDS);
      }

      log.debug({ entries: cacheKeys.length }, "wrote cache entries");
    }

    // Emit completion event
    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "cache-warm-complete",
        percent_complete: 100,
        eta_seconds: 0,
      },
    });

    log.info(
      { entries: cacheKeys.length, ttlSeconds: CACHE_TTL_SECONDS },
      "cache warm completed",
    );

    return {
      status: "success",
      projectId,
      cacheEntriesCount: cacheKeys.length,
      ttlSeconds: CACHE_TTL_SECONDS,
    };
  } catch (error) {
    log.error({ err: error }, "cache warm failed");

    throw toJobError(error);
  }
}
