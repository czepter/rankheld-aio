import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  createSerpMeasurementCompleteEvent,
  createSerpMeasurementFailedEvent,
  createSerpMeasurementPartialEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";
import {
  DEFAULT_SERP_DEPTH,
  SERP_MEASUREMENT_MAX_RETRIES,
  serpRetryDelayMs,
} from "#server/services/serp/constants";
import { componentLogger } from "#server/infra/logger";
import {
  classifyMeasurement,
  inferFailedPages,
  isShortList,
  isTaskInFlight,
  normalizeProviderError,
  type MeasurementClassification,
  type SerpFeatureSummary,
  type SerpMeasurementErrorCode,
} from "~~/shared/utils/serp-measurement";
import { depthOfResultCount } from "~~/shared/utils/serp-coverage";

import type { SerpResult } from "#server/workers/lib/serp/provider";
import type { NewSerpMeasurementRow } from "#server/repositories/serp-measurement.repo";

const log = componentLogger("serpMeasurement");

const ERROR_MESSAGE_MAX = 500;
const PROVIDER = "dataforseo";

/**
 * Deterministic DataForSEO task status codes where retrying the exact same
 * request cannot succeed. `40102` ("No Search Results") is still billed by
 * DataForSEO, so retrying it 2× turns every zero-result query into 3× daily
 * spend. Transient / rate-limit / server codes (`40202`, `40209`, `42900`,
 * `5xxxx`, unknown/null) remain retryable.
 */
const TERMINAL_PROVIDER_STATUS_CODES = new Set([
  40102, // No Search Results
  40400, // Not Found
  40401, // Task Not Found
  40402, // Task Expired
  40501, // Invalid Field
]);

export function isTerminalProviderStatusCode(
  statusCode: number | null,
): boolean {
  return statusCode !== null && TERMINAL_PROVIDER_STATUS_CODES.has(statusCode);
}

const truncate = (message: string | null | undefined): string | null =>
  message ? message.slice(0, ERROR_MESSAGE_MAX) : null;

const todayUtc = () => new Date().toISOString().slice(0, 10);

/**
 * Classify a parsed SERP payload.
 *
 * DataForSEO answers ONE task per unit, not one request per page, so a page
 * failure is only detectable as a hole in the rank sequence (see
 * `inferFailedPages`). A list that ends before the requested depth is `partial`
 * with no failed pages, at the depth it reached (whole result pages).
 */
export function classifyParsedPayload(
  parsed: Pick<SerpResult, "items" | "depthRequested">,
): {
  classification: MeasurementClassification;
  errorCode: SerpMeasurementErrorCode | null;
  errorMessage: string | null;
} {
  const depthRequested = parsed.depthRequested ?? DEFAULT_SERP_DEPTH;
  const empty = parsed.items.length === 0;
  const ranks = parsed.items.map((item) => item.rank);
  const lastRank = Math.max(0, ...ranks);
  const classification = classifyMeasurement({
    depthRequested,
    failedPages: empty ? [] : inferFailedPages(ranks, depthRequested),
    empty,
    deliveredDepth: depthOfResultCount(lastRank),
  });

  if (classification.status === "empty") {
    return {
      classification,
      errorCode: "empty_response",
      errorMessage: "Task succeeded but returned no organic results",
    };
  }
  if (classification.status === "ok") {
    return { classification, errorCode: null, errorMessage: null };
  }
  return {
    classification,
    errorCode: "unknown",
    errorMessage: isShortList(classification)
      ? `Result list ended at position ${lastRank} of ${classification.depthRequested}`
      : `Result pages [${classification.failedPages.join(", ")}] returned no organic results`,
  };
}

export type MeasurementContext = {
  serpKeywordId: number;
  date: string;
  providerTaskId: string | null;
  startedAt: Date;
  finishedAt: Date;
  retryCount: number;
};

export function buildMeasurementRow(
  classification: MeasurementClassification,
  context: MeasurementContext,
  extra: {
    errorCode: SerpMeasurementErrorCode | null;
    errorMessage: string | null;
    serpFeatures?: SerpFeatureSummary | null;
    restoredFromWeb?: boolean;
  },
): NewSerpMeasurementRow {
  return {
    serpKeywordId: context.serpKeywordId,
    date: context.date,
    status: classification.status,
    depthRequested: classification.depthRequested,
    depthFetched: classification.depthFetched,
    pagesRequested: classification.pagesRequested,
    pagesOk: classification.pagesOk,
    failedPages: classification.failedPages,
    provider: PROVIDER,
    providerTaskId: context.providerTaskId,
    errorCode: extra.errorCode,
    errorMessage: truncate(extra.errorMessage),
    retryCount: context.retryCount,
    startedAt: context.startedAt,
    finishedAt: context.finishedAt,
    serpFeatures: extra.serpFeatures ?? null,
    restoredFromWeb: extra.restoredFromWeb ?? false,
  };
}

/** When the task was dispatched; falls back to the finish time. */
export async function resolveStartedAt(
  providerTaskId: string | null,
  fallback: Date,
): Promise<Date> {
  if (!providerTaskId) return fallback;
  return (await serpTaskLogRepo.findEnqueuedAt(providerTaskId)) ?? fallback;
}

/**
 * Re-enqueue the unit after a partial/failed/empty outcome — task-level, since
 * the provider offers no per-page retry. Bounded by `retry_count` on the day's
 * measurement row, so a persistently broken keyword costs at most
 * `SERP_MEASUREMENT_MAX_RETRIES` extra tasks per day.
 *
 * Returns the retry count to store on the row.
 */
export async function planRetry(
  serpKeywordId: number,
  previousRetryCount: number,
): Promise<number> {
  if (previousRetryCount >= SERP_MEASUREMENT_MAX_RETRIES) {
    return previousRetryCount;
  }
  const next = previousRetryCount + 1;
  try {
    // Dynamic import: the queue module opens Redis connections on first use,
    // same arrangement as services/scheduling/worker-task-schedules.ts.
    const { queues } = await import("#server/workers/queues");
    await queues.serpEnqueue.add(
      `serp-retry-${serpKeywordId}-${Date.now()}`,
      {
        serpKeywordIds: [serpKeywordId],
        triggeredBy: "measurement-retry",
      },
      { delay: serpRetryDelayMs(next) },
    );
    return next;
  } catch (error) {
    log.error({ err: error, serpKeywordId }, "failed to schedule SERP retry");
    return previousRetryCount;
  }
}

/**
 * The `serp-fetch` audit row with the task's cost, which the admin spend view
 * adds up.
 */
export async function announceSerpFetch(input: {
  row: NewSerpMeasurementRow;
  cost: number | null;
  resultCount: number | null;
}): Promise<void> {
  const { row } = input;
  const status = row.status as "ok" | "partial" | "failed" | "empty";

  await recordWorkerTaskEvent({
    source: "api",
    eventType:
      status === "failed" || status === "empty" ? "failed" : "completed",
    taskName: "serp-fetch",
    status: status === "failed" || status === "empty" ? "failure" : "success",
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    summary: {
      serpKeywordId: row.serpKeywordId,
      cost: input.cost,
      resultCount: input.resultCount,
      providerTaskId: row.providerTaskId ?? null,
      status,
      // The project-timeline event this outcome fans out as, so the task log
      // can be read against rankheld_list_sync_events.
      projectEventType:
        status === "ok"
          ? "serp-measurement-complete"
          : status === "partial"
            ? "serp-measurement-partial"
            : "serp-measurement-failed",
      depthFetched: row.depthFetched ?? 0,
      depthRequested: row.depthRequested,
      failedPages: row.failedPages ?? [],
      errorCode: row.errorCode ?? null,
      retryCount: row.retryCount ?? 0,
      restoredFromWeb: row.restoredFromWeb ?? false,
    },
  });
}

/** The per-project timeline event of one stored measurement. */
export async function announceMeasurementToProjects(
  row: NewSerpMeasurementRow,
): Promise<void> {
  const status = row.status as "ok" | "partial" | "failed" | "empty";
  const depthFetched = row.depthFetched ?? 0;

  const problem = {
    serpKeywordId: row.serpKeywordId,
    date: row.date,
    depthFetched,
    depthRequested: row.depthRequested,
    failedPages: row.failedPages ?? [],
    errorCode: row.errorCode ?? null,
  };
  const event =
    status === "ok"
      ? createSerpMeasurementCompleteEvent(row.serpKeywordId, row.date, {
          depthFetched,
        })
      : status === "partial"
        ? createSerpMeasurementPartialEvent(problem)
        : createSerpMeasurementFailedEvent({ ...problem, status });

  const trackingProjects =
    await trackedKeywordRepo.listProjectIdsBySerpKeywordId(row.serpKeywordId);
  await Promise.all(
    trackingProjects.map((tracked) =>
      publishProjectEvent(tracked.projectId, event),
    ),
  );
}

/** Audit row + per-project fan-out for one stored outcome. */
export async function announceMeasurement(input: {
  row: NewSerpMeasurementRow;
  cost: number | null;
  resultCount: number | null;
}): Promise<void> {
  await announceSerpFetch(input);
  await announceMeasurementToProjects(input.row);
}

/**
 * Record a task the provider terminally rejected (status_code other than
 * 20000 that is not an in-flight code). Nothing is written to serp_rankings —
 * the unit simply was not measured — but the day now says so, with a reason.
 */
export async function recordTaskFailure(input: {
  serpKeywordId: number;
  providerTaskId: string | null;
  depthRequested: number | null;
  statusCode: number | null;
  statusMessage: string;
}): Promise<void> {
  if (isTaskInFlight(input.statusCode)) return;

  const finishedAt = new Date();
  const date = todayUtc();
  const startedAt = await resolveStartedAt(input.providerTaskId, finishedAt);
  const existing = await serpMeasurementRepo.findByUnitDate(
    input.serpKeywordId,
    date,
  );
  // A real result already stored for the day is never downgraded. The task is
  // still answered: left open it would keep the unit "in flight" and unmeasured
  // until the reconcile sweep gives up.
  if (existing && (existing.status === "ok" || existing.status === "partial")) {
    if (input.providerTaskId) {
      await serpTaskLogRepo.markRetrieved(input.providerTaskId);
    }
    return;
  }

  const classification = classifyMeasurement({
    depthRequested: input.depthRequested ?? DEFAULT_SERP_DEPTH,
    failedPages: [],
    empty: true,
  });
  const failed: MeasurementClassification = {
    ...classification,
    status: "failed",
  };
  const previousRetries = existing?.retryCount ?? 0;
  const retryCount = isTerminalProviderStatusCode(input.statusCode)
    ? previousRetries
    : await planRetry(input.serpKeywordId, previousRetries);
  const row = buildMeasurementRow(
    failed,
    {
      serpKeywordId: input.serpKeywordId,
      date,
      providerTaskId: input.providerTaskId,
      startedAt,
      finishedAt,
      retryCount,
    },
    {
      errorCode: normalizeProviderError(input.statusCode, input.statusMessage),
      errorMessage: `DataForSEO status ${input.statusCode ?? "?"}: ${input.statusMessage}`,
    },
  );
  await serpMeasurementRepo.recordFailedResult({
    measurement: row,
    providerTaskId: input.providerTaskId,
  });
  await announceMeasurement({ row, cost: null, resultCount: null });
}

/**
 * A task abandoned by the reconcile sweep never delivered: the day it was
 * enqueued gets a `failed`/`timeout` row unless a result is already stored.
 */
export async function recordAbandonedTasks(
  rows: { providerTaskId: string; serpKeywordId: number; enqueuedAt: Date }[],
): Promise<void> {
  const finishedAt = new Date();
  for (const task of rows) {
    const date = task.enqueuedAt.toISOString().slice(0, 10);
    const classification = classifyMeasurement({
      depthRequested: DEFAULT_SERP_DEPTH,
      failedPages: [],
      empty: true,
    });
    const row = buildMeasurementRow(
      { ...classification, status: "failed" },
      {
        serpKeywordId: task.serpKeywordId,
        date,
        providerTaskId: task.providerTaskId,
        startedAt: task.enqueuedAt,
        finishedAt,
        retryCount: 0,
      },
      {
        errorCode: "timeout",
        errorMessage: "Task abandoned: no result within the reconcile window",
      },
    );
    await serpMeasurementRepo.insertIgnoringDuplicates([row]);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
// Enqueue runs at 04:00 UTC and results land within hours; a day's window is
// treated as closed only once this many hours of the following day passed.
const WINDOW_GRACE_HOURS = 6;
const FILL_LOOKBACK_DAYS = 3;
const STALENESS_DAYS = { medium: 7, low: 30 } as const;

/**
 * The UTC date (`YYYY-MM-DD`) of the closed-day boundary for `now`.
 * `fillMissingMeasurements` checks the `FILL_LOOKBACK_DAYS` days strictly
 * before this date, so the set of closed days only advances once every 24h
 * (at `WINDOW_GRACE_HOURS` UTC).
 */
export function closedMeasurementDay(now = new Date()): string {
  return new Date(now.getTime() - WINDOW_GRACE_HOURS * 3_600_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Was a unit due for a measurement on `date`? High-frequency units are due
 * every day; medium/low only once their staleness window since the last stored
 * row passed (a unit without any earlier row is due).
 */
export function isUnitDueOn(
  fetchFrequency: string,
  lastRowDate: string | null,
  date: string,
): boolean {
  if (fetchFrequency === "high") return true;
  if (!lastRowDate) return true;
  const window =
    fetchFrequency === "low" ? STALENESS_DAYS.low : STALENESS_DAYS.medium;
  const elapsed =
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${lastRowDate}T00:00:00Z`)) /
    DAY_MS;
  return elapsed >= window;
}

/**
 * Whether a unit missed its measurement on `date`. A weekly or monthly unit
 * that was due is not judged until the day after has closed too: its run may
 * come a day late, and a result on the next day is the measurement it owed
 * (the carry-forward lets it stand for that day, see `serpCarryDays`). Later
 * than that it missed. `measuredNextDay` is null while the next day is open.
 */
export function isMissedOn(
  unit: {
    fetchFrequency: string;
    lastRowDate: string | null;
    measuredNextDay: boolean | null;
  },
  date: string,
): boolean {
  const { fetchFrequency, lastRowDate, measuredNextDay } = unit;
  if (!isUnitDueOn(fetchFrequency, lastRowDate, date)) return false;
  if (fetchFrequency === "high" || !lastRowDate) return true;
  const window =
    fetchFrequency === "low" ? STALENESS_DAYS.low : STALENESS_DAYS.medium;
  const elapsed =
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${lastRowDate}T00:00:00Z`)) /
    DAY_MS;
  if (elapsed > window) return true;
  return measuredNextDay === false;
}

/**
 * "Measurement did not happen": after a day's window closed, every unit that
 * was due that day but has no row gets a `failed`/`unknown` row, so a silent
 * night is visible instead of a quiet gap. Idempotent; an existing row (or a
 * result arriving later) always wins over the placeholder.
 *
 * Due-ness follows the fetch cadence: high-frequency units are due every day,
 * medium/low only once their staleness window since the last stored row passed
 * — otherwise a weekly keyword would be flagged six days out of seven. A weekly
 * or monthly run that comes a day late is no miss (see `isMissedOn`).
 */
export async function fillMissingMeasurements(now = new Date()): Promise<{
  dates: string[];
  inserted: number;
}> {
  const closedUpTo = new Date(now.getTime() - WINDOW_GRACE_HOURS * 3_600_000);
  const dates: string[] = [];
  let inserted = 0;

  for (let back = 1; back <= FILL_LOOKBACK_DAYS; back += 1) {
    const date = new Date(closedUpTo.getTime() - back * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const lacking = await serpMeasurementRepo.listActiveUnitsLackingRowOn(date);
    // The day after the first closed day is still open.
    const due = lacking.filter((unit) =>
      isMissedOn(
        { ...unit, measuredNextDay: back === 1 ? null : unit.measuredNextDay },
        date,
      ),
    );
    if (due.length === 0) continue;

    const classification = classifyMeasurement({
      depthRequested: DEFAULT_SERP_DEPTH,
      failedPages: [],
      empty: true,
    });
    const at = new Date(`${date}T23:59:59Z`);
    const rows = due.map((unit) =>
      buildMeasurementRow(
        { ...classification, status: "failed" },
        {
          serpKeywordId: unit.id,
          date,
          providerTaskId: null,
          startedAt: at,
          finishedAt: at,
          retryCount: 0,
        },
        { errorCode: "unknown", errorMessage: "Messung ausgeblieben" },
      ),
    );
    const count = await serpMeasurementRepo.insertIgnoringDuplicates(rows);
    if (count > 0) dates.push(date);
    inserted += count;
  }

  return { dates, inserted };
}
