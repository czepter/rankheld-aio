import { createHash } from "node:crypto";

import { getRateLimiter, type RateLimiter } from "#server/utils/rate-limiter";

/**
 * Google's URL Inspection quota is per Search Console property. Rankheld
 * keeps its own count in two Redis buckets per property, so that a person
 * asking for a page is told "used up" without a request being spent.
 *
 * The limits are Google's published per-property numbers (2,000 a day, 600 a
 * minute; checked against the usage limits page on 2026-12-11, not against
 * the live API). The reserve numbers are Rankheld's own. All belong in the
 * instance settings store of RANKH-43; until that exists they are constants.
 * Google's own 429 is the authority: it drains the bucket it concerns.
 */
export const URL_INSPECTION_QUOTA = {
  dailyLimit: 2000,
  perMinuteLimit: 600,
  /** Background runs stop while the day bucket holds this many or fewer. */
  reservedForUsers: 500,
  /** Background runs stop while the minute bucket holds this many or fewer. */
  minuteReserve: 100,
} as const;

const DAY_SECONDS = 86_400;
const MINUTE_SECONDS = 60;

/**
 * Google counts per Search Console property, and several projects (or the
 * same project after a reconnect) can use one property. So the buckets are
 * named after the property address, not after a Rankheld row.
 */
const propertyKey = (propertyUrl: string) =>
  createHash("sha256")
    .update(propertyUrl.trim().toLowerCase())
    .digest("hex")
    .slice(0, 24);
export const dayKey = (propertyUrl: string) =>
  `inspect:day:${propertyKey(propertyUrl)}`;
export const minuteKey = (propertyUrl: string) =>
  `inspect:minute:${propertyKey(propertyUrl)}`;

type Limiter = Pick<
  RateLimiter,
  "checkRateLimit" | "getStatus" | "drain" | "refund"
>;

/** `user`: a person or an agent asked. `background`: a scheduled run. */
export type InspectionRequester = "user" | "background";

export type QuotaDecision =
  { ok: true } | { ok: false; reason: "day" | "minute" | "reserve" };

/**
 * Takes one token from both buckets, or none. A background run additionally
 * needs the buckets to hold more than the reserve kept for people.
 */
export async function takeInspectionToken(
  propertyUrl: string,
  requester: InspectionRequester,
  limiter?: Limiter,
): Promise<QuotaDecision> {
  const bucket = limiter ?? (await getRateLimiter());
  const limits = URL_INSPECTION_QUOTA;

  const [day, minute] = await Promise.all([
    bucket.getStatus(dayKey(propertyUrl), limits.dailyLimit, DAY_SECONDS),
    bucket.getStatus(
      minuteKey(propertyUrl),
      limits.perMinuteLimit,
      MINUTE_SECONDS,
    ),
  ]);

  if (day.remaining < 1) return { ok: false, reason: "day" };
  if (minute.remaining < 1) return { ok: false, reason: "minute" };
  if (requester === "background") {
    if (day.remaining <= limits.reservedForUsers) {
      return { ok: false, reason: "reserve" };
    }
    if (minute.remaining <= limits.minuteReserve) {
      return { ok: false, reason: "reserve" };
    }
  }

  // The check above was a read; the takes are the atomic part. The minute
  // bucket goes first: if it refuses, the day's token is not spent, and if
  // the day then refuses, the minute token is handed back.
  const tookMinute = await bucket.checkRateLimit(
    minuteKey(propertyUrl),
    1,
    limits.perMinuteLimit,
    MINUTE_SECONDS,
  );
  if (!tookMinute.allowed) return { ok: false, reason: "minute" };
  const tookDay = await bucket.checkRateLimit(
    dayKey(propertyUrl),
    1,
    limits.dailyLimit,
    DAY_SECONDS,
  );
  if (!tookDay.allowed) {
    await bucket.refund(
      minuteKey(propertyUrl),
      1,
      limits.perMinuteLimit,
      MINUTE_SECONDS,
    );
    return { ok: false, reason: "day" };
  }
  return { ok: true };
}

/** Google said the quota is used up: nothing more until the bucket refills. */
export async function drainInspectionQuota(
  propertyUrl: string,
  bucket: "day" | "minute",
  limiter?: Limiter,
): Promise<void> {
  const target = limiter ?? (await getRateLimiter());
  if (bucket === "day") {
    await target.drain(dayKey(propertyUrl), DAY_SECONDS);
  } else {
    await target.drain(minuteKey(propertyUrl), MINUTE_SECONDS);
  }
}

export type InspectionQuota = {
  dayRemaining: number;
  dayLimit: number;
  minuteRemaining: number;
  minuteLimit: number;
  reservedForUsers: number;
};

/** Rankheld's own count: it refills evenly and can be lost with Redis. */
export async function getInspectionQuota(
  propertyUrl: string,
  limiter?: Limiter,
): Promise<InspectionQuota> {
  const bucket = limiter ?? (await getRateLimiter());
  const limits = URL_INSPECTION_QUOTA;
  const [day, minute] = await Promise.all([
    bucket.getStatus(dayKey(propertyUrl), limits.dailyLimit, DAY_SECONDS),
    bucket.getStatus(
      minuteKey(propertyUrl),
      limits.perMinuteLimit,
      MINUTE_SECONDS,
    ),
  ]);
  return {
    dayRemaining: day.remaining,
    dayLimit: limits.dailyLimit,
    minuteRemaining: minute.remaining,
    minuteLimit: limits.perMinuteLimit,
    reservedForUsers: limits.reservedForUsers,
  };
}
