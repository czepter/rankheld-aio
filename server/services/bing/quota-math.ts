/**
 * Pure reading of `GetUrlSubmissionQuota`. Bing does not say whether
 * `DailyQuota` is what is left today or the daily limit, so both readings are
 * handled and reconciled with the URLs our own log shows as sent today.
 */

export type DailyQuotaHint = {
  /** `DailyQuota` observed right before our last submission today. */
  before: number | null;
  /** `DailyQuota` observed right after it. */
  after: number | null;
  /** URLs that submission sent. */
  sent: number;
};

export type DailyQuotaReading = "remaining" | "limit" | "unknown";

export type DailyQuota = {
  /** URLs still allowed today; null when Bing gave no number. */
  remaining: number | null;
  /** The daily limit when the reading shows it, else null. */
  limit: number | null;
  reading: DailyQuotaReading;
};

function clamp(value: number): number {
  return Math.max(0, Math.trunc(value));
}

/**
 * - Nothing sent today by us: both readings agree, `remaining = dailyQuota`.
 * - Our last submission today saw the number drop: it counts what is left.
 * - It saw the number stay: it is the limit, so our log is subtracted.
 * - No observation to tell them apart: assume the limit, the safer reading,
 *   so we never promise more than Bing may allow.
 */
export function interpretDailyQuota(input: {
  dailyQuota: number | null;
  submittedToday: number;
  hint?: DailyQuotaHint | null;
}): DailyQuota {
  const { dailyQuota, submittedToday, hint } = input;
  if (dailyQuota === null || !Number.isFinite(dailyQuota)) {
    return { remaining: null, limit: null, reading: "unknown" };
  }
  const value = clamp(dailyQuota);
  if (submittedToday <= 0) {
    return { remaining: value, limit: null, reading: "remaining" };
  }
  if (hint && hint.before !== null && hint.after !== null && hint.sent > 0) {
    if (hint.after < hint.before) {
      return { remaining: value, limit: null, reading: "remaining" };
    }
    return {
      remaining: clamp(value - submittedToday),
      limit: value,
      reading: "limit",
    };
  }
  return {
    remaining: clamp(value - submittedToday),
    limit: value,
    reading: "limit",
  };
}

/** Monthly figure, clamped; null stays null. */
export function interpretMonthlyQuota(raw: number | null): number | null {
  if (raw === null || !Number.isFinite(raw)) return null;
  return clamp(raw);
}

/** Start of the UTC day that contains `now`. */
export function utcDayStart(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

/** The next UTC midnight after `now`. */
export function nextUtcMidnight(now: Date): Date {
  const start = utcDayStart(now);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}
