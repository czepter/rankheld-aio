import { FREQUENCY_INTERVAL_DAYS } from "./serp-cost-estimate";
import { isSerpFetchFrequency } from "./serp-fetch-frequency";

/**
 * Weekly measurement quota of an account. One measurement is one SERP reading
 * of one tracked keyword row (location, language and device are separate rows).
 * The quota belongs to the project owner and counts over all their projects.
 */

export const MEASUREMENT_QUOTA_EXCEEDED_CODE = "measurement_quota_exceeded";

/** Project transfer the recipient's quota cannot take; carries no numbers. */
export const TRANSFER_QUOTA_EXCEEDED_CODE = "transfer_quota_exceeded";

export const MAX_WEEKLY_MEASUREMENTS = 1_000_000;

/** Measurements a row on this cadence costs per week; unknown counts as medium. */
export function weeklyMeasurements(frequency: string): number {
  const tier = isSerpFetchFrequency(frequency) ? frequency : "medium";
  return Math.ceil(7 / FREQUENCY_INTERVAL_DAYS[tier]);
}

/** Paused rows are free. */
export function usedWeeklyMeasurements(
  rows: readonly { active: boolean; fetchFrequency: string }[],
): number {
  return rows.reduce(
    (sum, row) =>
      row.active ? sum + weeklyMeasurements(row.fetchFrequency) : sum,
    0,
  );
}

/** An account's quota and how much of it is in use. */
export type MeasurementQuota = { used: number; limit: number };

export type MeasurementQuotaCheck = {
  /** Before the action. */
  used: number;
  /** What the action adds; zero or negative when it does not raise usage. */
  requested: number;
  after: number;
  limit: number;
  free: number;
  /** Only an action that raises usage is refused; exactly at the limit is fine. */
  exceeds: boolean;
};

export function evaluateMeasurementQuota(
  limit: number,
  before: number,
  after: number,
): MeasurementQuotaCheck {
  const requested = after - before;
  return {
    used: before,
    requested,
    after,
    limit,
    free: Math.max(0, limit - before),
    exceeds: requested > 0 && after > limit,
  };
}

/** Admin view of one account's quota. */
export type AccountMeasurementQuota = {
  weeklyMeasurements: number | null;
  used: number;
};
