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

const dayKey = (propertyId: number) => `inspect:day:${propertyId}`;
const minuteKey = (propertyId: number) => `inspect:minute:${propertyId}`;

type Limiter = Pick<RateLimiter, "checkRateLimit" | "getStatus" | "drain">;

/** `user`: a person or an agent asked. `background`: a scheduled run. */
export type InspectionRequester = "user" | "background";

export type QuotaDecision =
  { ok: true } | { ok: false; reason: "day" | "minute" | "reserve" };

/**
 * Takes one token from both buckets, or none. A background run additionally
 * needs the buckets to hold more than the reserve kept for people.
 */
export async function takeInspectionToken(
  propertyId: number,
  requester: InspectionRequester,
  limiter?: Limiter,
): Promise<QuotaDecision> {
  const bucket = limiter ?? (await getRateLimiter());
  const limits = URL_INSPECTION_QUOTA;

  const [day, minute] = await Promise.all([
    bucket.getStatus(dayKey(propertyId), limits.dailyLimit, DAY_SECONDS),
    bucket.getStatus(
      minuteKey(propertyId),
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

  // The check above was a read; the take is the atomic part.
  const tookDay = await bucket.checkRateLimit(
    dayKey(propertyId),
    1,
    limits.dailyLimit,
    DAY_SECONDS,
  );
  if (!tookDay.allowed) return { ok: false, reason: "day" };
  const tookMinute = await bucket.checkRateLimit(
    minuteKey(propertyId),
    1,
    limits.perMinuteLimit,
    MINUTE_SECONDS,
  );
  if (!tookMinute.allowed) return { ok: false, reason: "minute" };
  return { ok: true };
}

/** Google said the quota is used up: nothing more until the bucket refills. */
export async function drainInspectionQuota(
  propertyId: number,
  bucket: "day" | "minute",
  limiter?: Limiter,
): Promise<void> {
  const target = limiter ?? (await getRateLimiter());
  if (bucket === "day") {
    await target.drain(dayKey(propertyId), DAY_SECONDS);
  } else {
    await target.drain(minuteKey(propertyId), MINUTE_SECONDS);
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
  propertyId: number,
  limiter?: Limiter,
): Promise<InspectionQuota> {
  const bucket = limiter ?? (await getRateLimiter());
  const limits = URL_INSPECTION_QUOTA;
  const [day, minute] = await Promise.all([
    bucket.getStatus(dayKey(propertyId), limits.dailyLimit, DAY_SECONDS),
    bucket.getStatus(
      minuteKey(propertyId),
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
