import { BACKLINK_PRICES } from "./backlink-prices";
import { roundUsd } from "./serp-cost-estimate";

/**
 * The archive of the project's own backlink figures (RANKH-54): the intervals,
 * when a project is due, and what recording costs per month. Pure, so the due
 * rule and the cost are tested without a database.
 *
 * Days are UTC calendar days as `YYYY-MM-DD`, like every cron.
 */

export const BACKLINK_ARCHIVE_INTERVALS = ["off", "weekly", "daily"] as const;
export type BacklinkArchiveInterval =
  (typeof BACKLINK_ARCHIVE_INTERVALS)[number];

export function isBacklinkArchiveInterval(
  value: unknown,
): value is BacklinkArchiveInterval {
  return (BACKLINK_ARCHIVE_INTERVALS as readonly unknown[]).includes(value);
}

/** Where a snapshot row comes from. Priority when two meet on one day: scheduled, manual, provider history. */
export const BACKLINK_SNAPSHOT_SOURCES = [
  "scheduled",
  "manual",
  "provider_history",
] as const;
export type BacklinkSnapshotSource = (typeof BACKLINK_SNAPSHOT_SOURCES)[number];

export const BACKLINK_SNAPSHOT_PRIORITY: Record<
  BacklinkSnapshotSource,
  number
> = { scheduled: 3, manual: 2, provider_history: 1 };

/** Days a weekly archive waits between two scheduled snapshots. */
export const BACKLINK_ARCHIVE_WEEKLY_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export function utcDayOf(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`). */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * Whether a project is due for a scheduled snapshot today. Weekly: none in the
 * last 7 days (a snapshot on day 1 makes day 8 due, days 2 to 7 not). Daily:
 * none today. `lastScheduledDay` is the newest `scheduled` row, null when
 * there is none. Manual and provider rows never count.
 */
export function isArchiveDue(
  interval: BacklinkArchiveInterval,
  lastScheduledDay: string | null,
  today: string,
): boolean {
  if (interval === "off") return false;
  if (lastScheduledDay === null) return true;
  const days = daysBetween(lastScheduledDay, today);
  return interval === "weekly"
    ? days >= BACKLINK_ARCHIVE_WEEKLY_DAYS
    : days >= 1;
}

/** Snapshots per UTC month: the average, and the most a month can hold. */
export const BACKLINK_ARCHIVE_RUNS_PER_MONTH: Record<
  Exclude<BacklinkArchiveInterval, "off">,
  { expected: number; max: number }
> = {
  weekly: { expected: 30.4375 / BACKLINK_ARCHIVE_WEEKLY_DAYS, max: 5 },
  daily: { expected: 30.4375, max: 31 },
};

/** What one scheduled snapshot costs: one `summary` request, one row. */
export function backlinkSnapshotPriceUsd(): number {
  return roundUsd(BACKLINK_PRICES.taskUsd + BACKLINK_PRICES.rowUsd);
}

/** The monthly cost of recording: what an average month and the worst month cost. */
export function archiveMonthlyCostUsd(interval: BacklinkArchiveInterval): {
  expectedUsd: number;
  maxUsd: number;
  runs: number;
} {
  if (interval === "off") return { expectedUsd: 0, maxUsd: 0, runs: 0 };
  const runs = BACKLINK_ARCHIVE_RUNS_PER_MONTH[interval];
  const price = backlinkSnapshotPriceUsd();
  return {
    expectedUsd: roundUsd(runs.expected * price),
    maxUsd: roundUsd(runs.max * price),
    runs: runs.max,
  };
}

/** `YYYY-MM-01` of the month `months - 1` months before the month of `now` (so `months` points including this one). */
export function historyDateFrom(now: Date, months: number): string {
  const first = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1),
  );
  return first.toISOString().slice(0, 10);
}

/** First day of the month of a `YYYY-MM` key or any `YYYY-MM-DD` day. */
export function monthStartOf(value: string): string {
  return `${value.slice(0, 7)}-01`;
}
