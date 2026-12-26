import {
  SERP_MEASUREMENT_MAX_RETRIES,
  serpRetryDelayMs,
} from "#server/services/serp/constants";
import { subtractDaysIso } from "#server/utils/date-window";

// No repository imports here on purpose — see ./alert-rules.ts for why.
//
// Wording: a query is one request to Google through DataForSEO, a measurement
// is the stored result of a unit for one day (one serp_rankings row, keyed by
// its UTC `date`). The marker is `tracked_keywords.alert_evaluated_through`,
// the newest measurement day the alert run has evaluated for a tracking.

/** Slack on top of the longest retry backoff before a measurement counts as settled. */
export const ALERT_SETTLE_MARGIN_MS = 5 * 60 * 1000;

/**
 * How long a measurement must have been left alone before the alert run
 * evaluates it (15 minutes with the default of two retries). A retry or a miss
 * recheck is a delayed job with no open serp_task_log row while it waits, so
 * "no open task" alone does not mean the day's result is final. A row written
 * more recently than this may still be overwritten and is left for the next
 * run. Together with an open task (abandoned after at most three days) this
 * can delay an alert by up to three days, never indefinitely.
 */
export const ALERT_SETTLE_MS =
  serpRetryDelayMs(SERP_MEASUREMENT_MAX_RETRIES) + ALERT_SETTLE_MARGIN_MS;

/**
 * Measurement days the alert run looks back over, for the current measurement
 * and for its baseline. Same span as the listing
 * (`RECENT_RANKINGS_LOOKBACK_DAYS`), which covers the slowest cadence ("low",
 * every 30 days) three times over. A baseline older than this is not found and
 * the measurement is evaluated without one, which raises no positional alert.
 */
export const ALERT_LOOKBACK_DAYS = 90;

/**
 * Oldest measurement, in days before the run's UTC day, that a tracking which
 * was never evaluated (marker NULL: every tracking right after the deploy of
 * migration 0041, every new tracking) can raise an alert for. 0 = only the
 * run's own day; anything older is taken over silently. The old code never
 * reported a measurement of the run's day before that run, so this neither
 * repeats an old alert nor floods the first mail with old pairs.
 */
export const ALERT_INITIAL_MAX_AGE_DAYS = 0;

/** What the rule needs to know about one ranking row of the tracking's unit. */
export type AlertRow = {
  /** UTC measurement day, `YYYY-MM-DD`. */
  date: string;
  /** When the row was last written; an overwrite moves it. */
  fetchedAt: Date;
  /**
   * The row may be compared: the own page is in the list, or the list reaches
   * the measurement depth or its natural end (`isLossConfirmable`). Past the
   * end of a shorter list, the own absence means nothing here, also where the
   * readers count it as measured to 30 (RANKH-169).
   */
  eligible: boolean;
};

export type AlertFreshnessInput<R extends AlertRow> = {
  /** Ranking rows of the tracking's unit inside the window, newest first. */
  rowsNewestFirst: readonly R[];
  /** `alert_evaluated_through`, or null when the tracking was never evaluated. */
  marker: string | null;
  active: boolean;
  /** When the tracking last became active (`tracked_keywords.activated_at`). */
  activatedAt: Date;
  /** The unit has an open serp_task_log row: a query is still out. */
  unitBusy: boolean;
  now: Date;
};

export type AlertDecision<R extends AlertRow> =
  /** Something may still overwrite the measurement; marker unchanged. */
  | { kind: "wait" }
  /** No measurement newer than the marker; marker unchanged. */
  | { kind: "none" }
  /** Take the measurement over without an alert; marker moves to `through`. */
  | { kind: "silent"; through: string }
  /**
   * Compare `current` against `baseline` (null: nothing to compare with, no
   * positional alert). The marker moves to `through` once the run is done
   * with the project (see ranking-alerts.ts for when that is).
   */
  | { kind: "evaluate"; current: R; baseline: R | null; through: string };

const utcMidnight = (isoDay: string): number =>
  Date.parse(`${isoDay}T00:00:00.000Z`);

/**
 * At most one alert per tracking and measurement day, and only for a
 * measurement nothing will overwrite any more.
 *
 * In this order:
 * 1. wait: the unit has an open task, or a row newer than the marker was
 *    written within ALERT_SETTLE_MS.
 * 2. none: no eligible row newer than the marker.
 * 3. marker NULL: evaluate only a measurement of the run's UTC day (see
 *    ALERT_INITIAL_MAX_AGE_DAYS) of a tracking already active before that
 *    day began; otherwise silent.
 * 4. paused tracking: silent. It reports nothing while paused, and after the
 *    reactivation the first new measurement is compared with the last one
 *    seen before, not summed up over the pause.
 * 5. evaluate the newest eligible row against the newest eligible row the
 *    marker already covers. After missed runs that is the last evaluated
 *    state, not a day nobody was told about.
 */
export function decideAlertComparison<R extends AlertRow>(
  input: AlertFreshnessInput<R>,
): AlertDecision<R> {
  const { marker, rowsNewestFirst: rows } = input;
  const isNew = (row: AlertRow) => marker === null || row.date > marker;

  if (input.unitBusy) return { kind: "wait" };
  const settledBefore = input.now.getTime() - ALERT_SETTLE_MS;
  if (rows.some((row) => isNew(row) && row.fetchedAt.getTime() > settledBefore))
    return { kind: "wait" };

  const current = rows.find((row) => row.eligible && isNew(row));
  if (!current) return { kind: "none" };
  const through = current.date;

  if (marker === null) {
    const runDay = input.now.toISOString().slice(0, 10);
    const recentEnough =
      current.date >= subtractDaysIso(runDay, ALERT_INITIAL_MAX_AGE_DAYS);
    const activeBeforeDay =
      input.activatedAt.getTime() < utcMidnight(current.date);
    if (!recentEnough || !activeBeforeDay) return { kind: "silent", through };
  }

  if (!input.active) return { kind: "silent", through };

  const baseline =
    rows.find(
      (row) =>
        row.eligible &&
        (marker === null ? row.date < current.date : row.date <= marker),
    ) ?? null;
  return { kind: "evaluate", current, baseline, through };
}
