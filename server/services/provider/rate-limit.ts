import { randomUUID } from "node:crypto";

import { getRedis } from "#server/infra/redis";
import { ServiceError } from "#server/services/errors";

/**
 * Limits the provider sets per account, shared by every project and user of
 * this installation. A request over the limit is answered by the provider with
 * an error that can still be billed, so the request is held back here instead.
 */

/** Google Ads live endpoints: "no more than 12 requests per minute per account". */
export const ADS_LIVE_REQUESTS_PER_MINUTE = 12;

const ADS_LIVE_WINDOW_MS = 60_000;
const ADS_LIVE_KEY = "provider:ratelimit:dataforseo-ads-live";

/**
 * A sliding window over a sorted set: the members are the requests, their
 * score is the time they were let through. Entries older than the window are
 * dropped first, then the request is let through only while fewer than `limit`
 * remain. An entry stays until the window has passed *after* its second, so
 * even a window that includes both of its ends holds at most `limit` requests.
 * One script, so every worker and server process counts on the same budget and
 * two requests cannot both take the last slot.
 *
 * ARGV: now in ms (negative: ask Redis), limit, window in ms, member.
 * Returns `{1, 0}` when let through, else `{0, ms until the next slot}`.
 */
const SLIDING_WINDOW_SCRIPT = `
local now = tonumber(ARGV[1])
if now < 0 then
  local t = redis.call('TIME')
  now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
end
local limit = tonumber(ARGV[2])
local window = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', '(' .. (now - window))
if redis.call('ZCARD', KEYS[1]) < limit then
  redis.call('ZADD', KEYS[1], now, ARGV[4])
  redis.call('PEXPIRE', KEYS[1], window + 1000)
  return {1, 0}
end
local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
return {0, tonumber(oldest[2]) + window + 1 - now}
`;

export type SlotResult =
  | { allowed: true }
  | { allowed: false; retryAfterMs: number };

/**
 * Takes one slot of a sliding window. `nowMs` is for tests (a moved clock);
 * left out, Redis' own clock decides, so servers with different clocks agree.
 */
export async function takeSlidingWindowSlot(
  key: string,
  window: { limit: number; windowMs: number },
  nowMs?: number,
): Promise<SlotResult> {
  const [allowed, retryAfterMs] = (await getRedis().eval(
    SLIDING_WINDOW_SCRIPT,
    1,
    key,
    nowMs ?? -1,
    window.limit,
    window.windowMs,
    randomUUID(),
  )) as [number, number];
  return allowed === 1
    ? { allowed: true }
    : { allowed: false, retryAfterMs: Number(retryAfterMs) };
}

/**
 * Takes one request slot of the Google Ads live endpoints, at most 12 in any
 * 60 seconds. When none is free it throws 429 `provider_busy` before anything
 * is sent. When the limiter itself cannot answer (Redis is down) it throws 503
 * `provider_throttle_unavailable`: a paid request goes out only when it is
 * known to be within the provider's limit.
 */
export async function takeAdsLiveSlot(nowMs?: number): Promise<void> {
  let result: SlotResult;
  try {
    result = await takeSlidingWindowSlot(
      ADS_LIVE_KEY,
      { limit: ADS_LIVE_REQUESTS_PER_MINUTE, windowMs: ADS_LIVE_WINDOW_MS },
      nowMs,
    );
  } catch {
    throw new ServiceError(
      503,
      "The request limit of the data provider could not be checked; nothing was sent, try again shortly",
      { code: "provider_throttle_unavailable" },
    );
  }
  if (result.allowed) return;
  throw new ServiceError(
    429,
    "The data provider is busy right now; try again in a few seconds",
    {
      code: "provider_busy",
      retryAfterSeconds: Math.max(1, Math.ceil(result.retryAfterMs / 1000)),
    },
  );
}
