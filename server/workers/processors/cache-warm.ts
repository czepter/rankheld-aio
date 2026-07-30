import {
  loadLatestProjectSnapshots,
  loadTopPages,
  loadTopQueries,
} from "#server/services/cache/warm-payload";
import { findProjectByIdAsSystem } from "#server/services/projects/ownership";
import { asSystem } from "#server/services/context";
import { publishProjectEvent } from "#server/services/events/project-events";
import { missingRow, toJobError } from "../lib/job-failures";
import { Redis } from "ioredis";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");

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

  console.log(`[cacheWarm] Processing cache warm for project ${projectId}`);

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
    console.log(`[cacheWarm] Step 1: Caching project snapshots`);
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
    console.log(`[cacheWarm] Step 2: Caching top queries`);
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
    console.log(`[cacheWarm] Step 3: Caching top pages`);
    const topPages = await loadTopPages(projectId, new Date());

    if (topPages.length > 0) {
      const key = `projects:${projectId}:pages`;
      cacheOps[key] = JSON.stringify(topPages);
    }

    // Step 4: Write all cache entries in batch using MSET
    console.log(`[cacheWarm] Step 4: Writing to Redis`);
    const cacheKeys = Object.keys(cacheOps);

    if (cacheKeys.length > 0) {
      // Build MSET arguments: [key1, value1, key2, value2, ...]
      const msetArgs: (string | number)[] = [];
      for (const key of cacheKeys) {
        msetArgs.push(key);
        msetArgs.push(cacheOps[key]);
      }

      // Use MSET to set all keys at once
      await redis.mset(...msetArgs);

      // Set expiration for each key
      for (const key of cacheKeys) {
        await redis.expire(key, CACHE_TTL_SECONDS);
      }

      console.log(
        `[cacheWarm] Wrote ${cacheKeys.length} cache entries to Redis`,
      );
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

    console.log(`[cacheWarm] Cache warm complete for project ${projectId}`);

    return {
      status: "success",
      projectId,
      cacheEntriesCount: cacheKeys.length,
      ttlSeconds: CACHE_TTL_SECONDS,
    };
  } catch (error) {
    console.error(
      `[cacheWarm] Error processing cache warm for project ${projectId}:`,
      error,
    );

    throw toJobError(error);
  }
}
