/**
 * Measure mode of a tracked keyword and every time and tolerance value of the
 * "be sure" chain, in one place. No `process.env` and no I/O, so the same
 * values reach the worker, the server and the client.
 *
 * Wording: a query ("Abfrage") is one request to Google through DataForSEO, a
 * measurement ("Messung") is the stored result of a unit for one day.
 */

export const SERP_MEASURE_MODES = ["once", "be_sure"] as const;

export type SerpMeasureMode = (typeof SERP_MEASURE_MODES)[number];

export const DEFAULT_SERP_MEASURE_MODE: SerpMeasureMode = "once";

export function isSerpMeasureMode(value: unknown): value is SerpMeasureMode {
  return (
    typeof value === "string" &&
    (SERP_MEASURE_MODES as readonly string[]).includes(value)
  );
}

const MINUTE_MS = 60_000;

/** Minimum time between sending two queries of a chain. */
export const BE_SURE_GAP_MS = 20 * MINUTE_MS;

/** Two queries agree when every domain differs by at most this many places. */
export const BE_SURE_TOLERANCE = 2;

/** Latest completion of a chain, counted from sending its first query. */
export const BE_SURE_MAX_CHAIN_MS = 120 * MINUTE_MS;

/** Interval of the chain tick. */
export const BE_SURE_TICK_MS = 5 * MINUTE_MS;

/** Cron expression of the tick, derived so the interval exists only once. */
export const BE_SURE_TICK_CRON = `*/${BE_SURE_TICK_MS / MINUTE_MS} * * * *`;

/**
 * A chain counts as due this long before its `next_check_at`. A tick that ran
 * a few seconds after its cron minute would otherwise push the next check just
 * past the following tick and halve the polling rate.
 */
export const BE_SURE_TICK_SLACK_MS = MINUTE_MS;

/**
 * Internal deadline: one tick before the hard limit, so the tick that closes
 * the chain still falls inside `BE_SURE_MAX_CHAIN_MS`.
 */
export const BE_SURE_DEADLINE_MS = BE_SURE_MAX_CHAIN_MS - BE_SURE_TICK_MS;

/** After this nothing is sent any more, the answer would arrive too late. */
export const BE_SURE_LAST_DISPATCH_MS = 90 * MINUTE_MS;

/** Upper limit per chain, technical failures included. */
export const BE_SURE_MAX_QUERIES = 3;

/** Queries of a usual chain. Only used by the cost estimate. */
export const BE_SURE_TYPICAL_QUERIES = 2;
