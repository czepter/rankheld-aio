import { isIP } from "node:net";

import { normalizeAddress } from "#server/utils/client-address";
import { getRateLimiter } from "#server/utils/rate-limiter";

function expandIpv6Hextets(address: string): number[] | null {
  let normalized = address.toLowerCase();
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.includes(".")) {
    const v4Part = normalized.slice(lastColon + 1);
    const octets = v4Part.split(".").map((n) => Number(n));
    if (
      octets.length !== 4 ||
      octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      return null;
    }
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) return null;

  const parseHalf = (part: string): number[] | null => {
    if (!part) return [];
    const groups = part.split(":");
    const parsed: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      parsed.push(parseInt(g, 16));
    }
    return parsed;
  };

  const left = parseHalf(halves[0] ?? "");
  const right = halves.length === 2 ? parseHalf(halves[1] ?? "") : [];
  if (!left || !right) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function formatIpv6Canonical(hextets: number[]): string {
  // RFC 5952: compress the longest run of >= 2 consecutive zero hextets.
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < hextets.length; i++) {
    if (hextets[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen += 1;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return hextets.map((h) => h.toString(16)).join(":");
  }
  const left = hextets
    .slice(0, bestStart)
    .map((h) => h.toString(16))
    .join(":");
  const right = hextets
    .slice(bestStart + bestLen)
    .map((h) => h.toString(16))
    .join(":");
  return `${left}::${right}`;
}

/**
 * Normalizes a client IP for rate-limit keys. IPv4 addresses (and IPv4-mapped
 * IPv6 addresses) are kept as exact host addresses; IPv6 addresses are grouped
 * into their `/64` prefix so rotating interface identifiers inside a single
 * residential or cloud `/64` allocation cannot bypass per-IP rate limits.
 */
export function rateLimitIpKey(rawIp: string): string {
  const normalized = normalizeAddress(rawIp);
  if (!normalized) return rawIp.trim() || "unknown";
  if (isIP(normalized) === 4) return normalized;
  const hextets = expandIpv6Hextets(normalized);
  if (!hextets) return normalized;
  const prefix = [
    hextets[0]!,
    hextets[1]!,
    hextets[2]!,
    hextets[3]!,
    0,
    0,
    0,
    0,
  ];
  return `${formatIpv6Canonical(prefix)}/64`;
}

export type RedisRateLimitOutcome =
  { ok: true; allowed: boolean } | { ok: false; error: unknown };

/**
 * Checks a Redis-backed rate limit with a bounded wait time and without
 * leaking `unhandledRejection` events if the underlying Redis promise settles
 * with an error after the timeout has already won the race.
 */
export async function checkRedisRateLimitWithTimeout(
  bucketKey: string,
  rate: number,
  windowSeconds: number,
  waitMs = 500,
): Promise<RedisRateLimitOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const redisPromise = getRateLimiter().then((limiter) => {
    if (typeof limiter.isReady === "function" && !limiter.isReady()) {
      throw new Error("Redis is not ready");
    }
    return limiter.checkRateLimit(bucketKey, 1, rate, windowSeconds);
  });
  // Attach a no-op rejection handler immediately so a late rejection after the
  // timeout loses the race never surfaces as an unhandledRejection.
  redisPromise.catch(() => {});

  try {
    const result = await Promise.race([
      redisPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error("Redis did not answer"));
        }, waitMs);
      }),
    ]);
    return { ok: true, allowed: result.allowed };
  } catch (error) {
    return {
      ok: false,
      error: timedOut ? new Error("Redis did not answer") : error,
    };
  } finally {
    clearTimeout(timer);
  }
}

type FallbackBucket = { count: number; resetAt: number };

/**
 * In-process fixed-window fallback limiter used when Redis is unreachable.
 * Keeps a dedicated global bucket outside the bounded per-key Map so high
 * key cardinality (e.g. > maxKeys distinct IPs) can never evict the global cap.
 */
export function createFallbackLimiter(options: {
  windowSeconds: number;
  maxKeys?: number;
}) {
  const windowMs = options.windowSeconds * 1000;
  const maxKeys = options.maxKeys ?? 2048;
  const buckets = new Map<string, FallbackBucket>();
  let globalBucket: FallbackBucket | null = null;

  function consumeKey(
    key: string,
    limit: number,
    nowMs: number,
  ): number | null {
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      if (buckets.size >= maxKeys) {
        for (const [k, v] of buckets) {
          if (v.resetAt <= nowMs) buckets.delete(k);
        }
        if (buckets.size >= maxKeys) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) buckets.delete(oldestKey);
        }
      }
      buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
      return null;
    }
    if (existing.count >= limit) {
      return Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
    }
    existing.count += 1;
    return null;
  }

  function consumeGlobal(limit: number, nowMs: number): number | null {
    if (!globalBucket || globalBucket.resetAt <= nowMs) {
      globalBucket = { count: 1, resetAt: nowMs + windowMs };
      return null;
    }
    if (globalBucket.count >= limit) {
      return Math.max(1, Math.ceil((globalBucket.resetAt - nowMs) / 1000));
    }
    globalBucket.count += 1;
    return null;
  }

  function reset(): void {
    buckets.clear();
    globalBucket = null;
  }

  return { consumeKey, consumeGlobal, reset };
}
