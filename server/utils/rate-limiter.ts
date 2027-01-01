import type { Redis } from "ioredis";

import { getRedis } from "#server/infra/redis";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("rateLimiter");

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

export interface FixedWindowResult {
  allowed: boolean;
  remaining: number;
  retryAfter: number;
}

/**
 * Rate limiter using Redis with token bucket algorithm.
 * Prevents GSC API quota exhaustion using Lua script for atomic operations.
 *
 * Implementation:
 * - Token bucket algorithm: refills at fixed intervals
 * - Atomic operations via Lua EVALSHA
 * - Per-user rate limits to prevent quota exhaustion
 * - Returns { allowed, remaining, resetAt } for caller to handle backoff
 *
 * Default: 1000 requests per 3600 seconds (1 req/3.6 sec)
 * Suitable for GSC API: ~1 million quota/month = ~385 req/day = 16 req/hour
 */

// Lua script for atomic token bucket check-and-decrement
const RATE_LIMIT_SCRIPT = `
local key = KEYS[1]
local tokens_requested = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local window = tonumber(ARGV[3])
local now = tonumber(ARGV[4])

local bucket = redis.call('HGETALL', key)
local tokens_remaining = rate
local last_refill_at = now

if #bucket > 0 then
  tokens_remaining = tonumber(bucket[2])
  last_refill_at = tonumber(bucket[4])
end

-- Calculate refill based on elapsed time
local elapsed = math.max(0, now - last_refill_at)
local refill_amount = (elapsed / window) * rate
tokens_remaining = math.min(rate, tokens_remaining + refill_amount)

-- Check if we have enough tokens
if tokens_remaining >= tokens_requested then
  tokens_remaining = tokens_remaining - tokens_requested
  redis.call('HSET', key, 'tokens_remaining', tokens_remaining, 'last_refill_at', now)
  redis.call('EXPIRE', key, window)
  return { 1, math.floor(tokens_remaining), now + window }
else
  -- Update last refill but don't deduct tokens
  redis.call('HSET', key, 'tokens_remaining', tokens_remaining, 'last_refill_at', now)
  redis.call('EXPIRE', key, window)
  return { 0, math.floor(tokens_remaining), now + window }
end
`;

// Lua script for atomic fixed-window consume (no refill until window expires,
// retries while blocked never extend TTL)
const FIXED_WINDOW_CONSUME_SCRIPT = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])

local current = tonumber(redis.call('GET', key) or '0')
if current >= limit then
  local ttl = redis.call('TTL', key)
  if ttl < 0 then
    redis.call('EXPIRE', key, window)
    ttl = window
  end
  return { 0, 0, ttl }
end

local next_val = redis.call('INCR', key)
if next_val == 1 then
  redis.call('EXPIRE', key, window)
end
local ttl = redis.call('TTL', key)
if ttl < 0 then
  redis.call('EXPIRE', key, window)
  ttl = window
end
return { 1, math.max(0, limit - next_val), ttl }
`;

// Lua script for atomic decrement of a fixed-window counter (deletes at 0)
const FIXED_WINDOW_RELEASE_SCRIPT = `
local key = KEYS[1]
local current = tonumber(redis.call('GET', key) or '0')
if current <= 1 then
  redis.call('DEL', key)
  return 0
end
return redis.call('DECR', key)
`;

export class RateLimiter {
  private redis: Redis;
  private scriptSha: string | null = null;
  private fixedWindowConsumeSha: string | null = null;
  private fixedWindowReleaseSha: string | null = null;

  constructor(redis: Redis) {
    this.redis = redis;
  }

  /**
   * Whether the underlying Redis client is currently ready to serve commands.
   * When ioredis is disconnected (`reconnecting`, `close`, `end`), returning
   * `false` lets callers avoid piling up offline commands.
   */
  isReady(): boolean {
    const status = (this.redis as { status?: string } | undefined)?.status;
    return typeof status !== "string" || status === "ready";
  }

  /**
   * Initialize the rate limiter by loading the Lua scripts
   */
  async initialize(): Promise<void> {
    try {
      const [sha, fixedConsumeSha, fixedReleaseSha] = await Promise.all([
        this.redis.script("LOAD", RATE_LIMIT_SCRIPT),
        this.redis.script("LOAD", FIXED_WINDOW_CONSUME_SCRIPT),
        this.redis.script("LOAD", FIXED_WINDOW_RELEASE_SCRIPT),
      ]);
      this.scriptSha = String(sha);
      this.fixedWindowConsumeSha = String(fixedConsumeSha);
      this.fixedWindowReleaseSha = String(fixedReleaseSha);
      log.debug({ sha: this.scriptSha }, "rate limiter Lua scripts loaded");
    } catch (error) {
      log.error({ err: error }, "failed to load the rate limiter Lua script");
      throw new Error("Failed to initialize rate limiter", { cause: error });
    }
  }

  /**
   * Check rate limit and decrement tokens atomically
   *
   * @param userId Unique identifier (email, user ID, property ID)
   * @param tokensRequested Number of tokens to consume (default 1)
   * @param rate Total tokens per window (default 1000)
   * @param window Time window in seconds (default 3600)
   * @returns Result with allowed flag, remaining tokens, and reset time
   */
  async checkRateLimit(
    userId: string,
    tokensRequested: number = 1,
    rate: number = 1000,
    window: number = 3600,
    // Unix seconds. The Lua script already took `now` as ARGV[4] and computed
    // the refill from it; only the caller's ability to supply it was missing,
    // so the refill test had to sleep for a real 1.5 seconds to advance the
    // clock. A test that measures elapsed wall time is a test that gets
    // slower and flakier under load for no added coverage. Production never
    // passes this.
    nowSeconds: number = Math.floor(Date.now() / 1000),
  ): Promise<RateLimitResult> {
    if (!this.scriptSha) {
      throw new Error("Rate limiter not initialized");
    }

    const key = `gsc:rate-limit:${userId}`;
    const now = nowSeconds;

    try {
      const result = await this.redis.evalsha(
        this.scriptSha,
        1,
        key,
        tokensRequested.toString(),
        rate.toString(),
        window.toString(),
        now.toString(),
      );

      if (Array.isArray(result) && result.length === 3) {
        const [allowed, remaining, resetAt] = result;
        return {
          allowed: allowed === 1,
          remaining: remaining as number,
          resetAt: resetAt as number,
        };
      }

      throw new Error("Invalid script response");
    } catch (error) {
      // If script not found, reload and retry once
      if (error instanceof Error && error.message.includes("NOSCRIPT")) {
        await this.initialize();
        return this.checkRateLimit(
          userId,
          tokensRequested,
          rate,
          window,
          nowSeconds,
        );
      }
      throw error;
    }
  }

  /**
   * Get current rate limit status without modifying state
   *
   * @param userId Unique identifier
   * @param rate Total tokens per window (default 1000)
   * @param window Time window in seconds (default 3600)
   * @returns Current status
   */
  async getStatus(
    userId: string,
    rate: number = 1000,
    window: number = 3600,
  ): Promise<RateLimitResult> {
    const key = `gsc:rate-limit:${userId}`;
    const now = Math.floor(Date.now() / 1000);

    try {
      const bucket = await this.redis.hgetall(key);
      let tokensRemaining = rate;
      let lastRefillAt = now;

      if (bucket && Object.keys(bucket).length > 0) {
        tokensRemaining = parseInt(
          String(bucket.tokens_remaining) || String(rate),
          10,
        );
        lastRefillAt = parseInt(
          String(bucket.last_refill_at) || String(now),
          10,
        );
      }

      // Calculate refill based on elapsed time
      const elapsed = Math.max(0, now - lastRefillAt);
      const refillAmount = (elapsed / window) * rate;
      tokensRemaining = Math.min(rate, tokensRemaining + refillAmount);

      return {
        allowed: true,
        remaining: Math.floor(tokensRemaining),
        resetAt: now + window,
      };
    } catch (error) {
      log.error({ err: error, userId }, "failed to read rate limit status");
      throw error;
    }
  }

  /**
   * Gives tokens back, up to the bucket's size: for a token taken from one
   * bucket when another bucket then refused the same action.
   */
  async refund(
    userId: string,
    tokens: number,
    rate: number = 1000,
    window: number = 3600,
  ): Promise<void> {
    const key = `gsc:rate-limit:${userId}`;
    const bucket = await this.redis.hgetall(key);
    if (!bucket || Object.keys(bucket).length === 0) return;
    const left = Number(bucket.tokens_remaining ?? rate);
    await this.redis.hset(key, {
      tokens_remaining: String(Math.min(rate, left + tokens)),
    });
    await this.redis.expire(key, window);
  }

  /**
   * Empties a bucket: nothing is allowed until it refills. For when the
   * service on the other end says its own quota is used up.
   */
  async drain(
    userId: string,
    window: number = 3600,
    nowSeconds: number = Math.floor(Date.now() / 1000),
  ): Promise<void> {
    const key = `gsc:rate-limit:${userId}`;
    await this.redis.hset(key, {
      tokens_remaining: "0",
      last_refill_at: String(nowSeconds),
    });
    await this.redis.expire(key, window);
  }

  /**
   * Atomically checks and increments a fixed-window counter. Once `limit` is
   * reached, further calls return `allowed: false` until the window TTL
   * expires without extending the TTL.
   */
  async consumeFixedWindow(
    bucketKey: string,
    limit: number,
    windowSeconds: number,
  ): Promise<FixedWindowResult> {
    if (!this.fixedWindowConsumeSha) {
      throw new Error("Rate limiter not initialized");
    }

    const key = `gsc:rate-limit:${bucketKey}`;
    try {
      const result = await this.redis.evalsha(
        this.fixedWindowConsumeSha,
        1,
        key,
        limit.toString(),
        windowSeconds.toString(),
      );

      if (Array.isArray(result) && result.length === 3) {
        const [allowed, remaining, retryAfter] = result;
        return {
          allowed: allowed === 1,
          remaining: Number(remaining),
          retryAfter: Math.max(1, Number(retryAfter)),
        };
      }

      throw new Error("Invalid fixed-window script response");
    } catch (error) {
      if (error instanceof Error && error.message.includes("NOSCRIPT")) {
        await this.initialize();
        return this.consumeFixedWindow(bucketKey, limit, windowSeconds);
      }
      throw error;
    }
  }

  /**
   * Atomically decrements a fixed-window counter (deleting the key at zero).
   * Used to release a reserved slot when a request does not end in a failure.
   */
  async releaseFixedWindow(bucketKey: string): Promise<void> {
    if (!this.fixedWindowReleaseSha) {
      throw new Error("Rate limiter not initialized");
    }

    const key = `gsc:rate-limit:${bucketKey}`;
    try {
      await this.redis.evalsha(this.fixedWindowReleaseSha, 1, key);
    } catch (error) {
      if (error instanceof Error && error.message.includes("NOSCRIPT")) {
        await this.initialize();
        return this.releaseFixedWindow(bucketKey);
      }
      throw error;
    }
  }

  /**
   * Reset rate limit for a user (admin only)
   *
   * @param userId Unique identifier
   */
  async reset(userId: string): Promise<void> {
    const key = `gsc:rate-limit:${userId}`;
    try {
      await this.redis.del(key);
      log.info({ userId }, "rate limit reset");
    } catch (error) {
      log.error({ err: error, userId }, "failed to reset the rate limit");
      throw error;
    }
  }
}

/**
 * Export a singleton instance for use across the application
 */
let rateLimiterPromise: Promise<RateLimiter> | null = null;

/**
 * One limiter per process. The promise, not the instance, is shared: a caller
 * that arrives while the Lua script is still loading waits for it, instead of
 * getting a limiter that is not initialised yet.
 */
export function getRateLimiter(): Promise<RateLimiter> {
  rateLimiterPromise ??= (async () => {
    const limiter = new RateLimiter(getRedis());
    await limiter.initialize();
    return limiter;
  })().catch((error: unknown) => {
    rateLimiterPromise = null;
    throw error;
  });
  return rateLimiterPromise;
}
