import { defineProviderCall } from "../calls";

import {
  parseBacklinkHistory,
  parseBacklinkSummary,
  type BacklinkHistoryAnswer,
  type BacklinkSummaryAnswer,
} from "./backlinks-parse";
import { backlinkEstimate } from "./backlinks-price";
import {
  buildBacklinkHistoryRequest,
  buildBacklinkSummaryRequest,
  historyMaxRows,
  type BacklinkHistoryParams,
  type BacklinkHistoryRequest,
  type BacklinkSummaryParams,
  type BacklinkSummaryRequest,
} from "./backlinks-request";

/**
 * The paid calls of the backlink overview (RANKH-54). RANKH-55 adds its table
 * calls to this file. Nothing else sends these requests. Price:
 * `BACKLINK_PRICES` ($0.024 per task + $0.000036 per row, checked 2026-12-12).
 *
 * Feature key `backlinks` (6 h cache, `adhoc`) for a user's request and
 * `backlink_archive` (6 h cache, `scheduled`; called with `cache: "refresh"`)
 * for the archive cron; the caller picks it through its context. Backlink data
 * has no market: requests carry no location or language.
 *
 * `repeatable: false` on every call: a request that was billed and failed, or
 * timed out, is never sent a second time by the gateway.
 */

const BACKLINKS_BASE = "/v3/backlinks";
export const BACKLINKS_SUMMARY_PATH = `${BACKLINKS_BASE}/summary/live`;
export const BACKLINKS_HISTORY_PATH = `${BACKLINKS_BASE}/history/live`;

/** Below the 60 s lock of an identical request in the gateway. */
const TIMEOUT_MS = 45_000;

/** 40102 "no search results" is an answer (nothing is known about the target), not a failure. */
const ACCEPTED_STATUS_CODES = [20000, 40102] as const;

/** The figures of one target: counts, rank and spam scores. One row, so $0.024036. */
export const fetchBacklinkSummary = defineProviderCall<
  BacklinkSummaryParams,
  BacklinkSummaryRequest,
  BacklinkSummaryAnswer
>({
  provider: "dataforseo",
  endpoint: BACKLINKS_SUMMARY_PATH,
  repeatable: false,
  timeoutMs: TIMEOUT_MS,
  acceptStatusCodes: ACCEPTED_STATUS_CODES,
  normalize: buildBacklinkSummaryRequest,
  buildBody: (request) => [request],
  estimate: () => backlinkEstimate(1),
  parse: parseBacklinkSummary,
});

/** The monthly points of a domain: counts, new and lost, from `dateFrom` on. */
export const fetchBacklinkHistory = defineProviderCall<
  BacklinkHistoryParams,
  BacklinkHistoryRequest,
  BacklinkHistoryAnswer
>({
  provider: "dataforseo",
  endpoint: BACKLINKS_HISTORY_PATH,
  repeatable: false,
  timeoutMs: TIMEOUT_MS,
  acceptStatusCodes: ACCEPTED_STATUS_CODES,
  normalize: buildBacklinkHistoryRequest,
  buildBody: (request) => [request],
  estimate: (request) => backlinkEstimate(historyMaxRows(request.date_from)),
  parse: parseBacklinkHistory,
});
