import { Redis } from "ioredis";
import {
  recordCacheHit,
  recordCacheMiss,
  logCacheOperation,
} from "./metrics";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

/**
 * Cache wrapper with automatic metrics recording
 */
export class CacheClient {
  /**
   * Get value from cache with metrics recording
   */
  async get<T>(key: string): Promise<T | null> {
    const startTime = Date.now();

    try {
      const value = await redis.get(key);

      if (value) {
        await recordCacheHit(key);
        logCacheOperation("hit", key, Date.now() - startTime);
        return JSON.parse(value) as T;
      } else {
        await recordCacheMiss(key);
        logCacheOperation("miss", key, Date.now() - startTime);
        return null;
      }
    } catch (error) {
      console.error(`[Cache] Error getting ${key}:`, error);
      await recordCacheMiss(key);
      return null;
    }
  }

  /**
   * Set value in cache
   */
  async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    try {
      const serialized = JSON.stringify(value);

      if (ttlSeconds) {
        await redis.setex(key, ttlSeconds, serialized);
      } else {
        await redis.set(key, serialized);
      }
    } catch (error) {
      console.error(`[Cache] Error setting ${key}:`, error);
    }
  }

  /**
   * Delete value from cache
   */
  async delete(key: string): Promise<void> {
    try {
      await redis.del(key);
    } catch (error) {
      console.error(`[Cache] Error deleting ${key}:`, error);
    }
  }

  /**
   * Clear all cache (careful!)
   */
  async clear(): Promise<void> {
    try {
      await redis.flushdb();
    } catch (error) {
      console.error("[Cache] Error clearing cache:", error);
    }
  }
}

export const cache = new CacheClient();
