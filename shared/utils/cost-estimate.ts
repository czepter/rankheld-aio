import { z } from "zod";

import type { UsdRange } from "./serp-cost-estimate";

/**
 * What a paid action will cost, in one shape for every feature, the UI and MCP.
 *
 * `expectedUsd` is the usual price, `maxUsd` the worst case (all retries used).
 * The spend guard reserves `maxUsd`, so a limit is never exceeded by a request
 * that behaves worse than expected.
 *
 * `assumptions` are i18n keys under `cost.assumptions.*` plus their parameters,
 * for example `{ key: "depth", params: { depth: 20 } }`. The UI renders them in
 * the user's language, MCP in English.
 */
/**
 * Every key an estimate can emit. A new one goes here, or the type check
 * refuses it; the i18n test then asks for its text in both languages.
 */
export const COST_ASSUMPTION_KEYS = [
  "adsTask",
  "backlinkArchiveRuns",
  "backlinkArchiveSeed",
  "backlinkBlocks",
  "backlinkRows",
  "cached",
  "clickstream",
  "depth",
  "gapTotalUnknown",
  "labsRows",
  "liveSerp",
  "localVolume",
  "monthlyForecast",
  "monthlyRise",
  "operators",
  "paaClicks",
  "pending",
  "priceUnverified",
  "relatedMayFollow",
  "retries",
  "retryBlocked",
  "searchOperator",
  "serpPreviewReads",
] as const;

export type CostAssumptionKey = (typeof COST_ASSUMPTION_KEYS)[number];

export type CostAssumption = {
  key: CostAssumptionKey;
  params?: Record<string, string | number | boolean>;
};

export type CostEstimate = {
  expectedUsd: number;
  maxUsd: number;
  /** What is bought: tasks, requests, keywords. Free text for the caller. */
  units: number;
  assumptions: CostAssumption[];
  /** Date the prices were last checked, `YYYY-MM-DD`. Null when no price table applies. */
  pricesAsOf?: string | null;
};

/**
 * An estimate as a project owner gets it: the amounts are null while
 * `spend.ownersSeeAmounts` is off; units and assumptions stay.
 */
export type ShownAmounts<T extends { expectedUsd: number; maxUsd: number }> =
  Omit<T, "expectedUsd" | "maxUsd"> & {
    expectedUsd: number | null;
    maxUsd: number | null;
    amountsVisible: boolean;
  };

/**
 * A rank-tracking estimate response with the shared `estimate` field added. The
 * old fields stay as they are; new callers read `estimate`.
 */
export type WithEstimate<T> = T & { estimate: CostEstimate };

/** An estimate that costs nothing: a cache hit, an empty selection, a free call. */
export const ZERO_COST_ESTIMATE: CostEstimate = {
  expectedUsd: 0,
  maxUsd: 0,
  units: 0,
  assumptions: [],
};

/**
 * Maps the existing rank-tracking `UsdRange` (`typicalUsd`, `worstCaseUsd`) to
 * the contract. The old fields stay on their responses; this adds the shared
 * shape next to them.
 */
export function toCostEstimate(
  range: UsdRange,
  units: number,
  assumptions: CostAssumption[] = [],
  pricesAsOf?: string | null,
): CostEstimate {
  return {
    expectedUsd: range.typicalUsd,
    maxUsd: range.worstCaseUsd,
    units,
    assumptions,
    ...(pricesAsOf !== undefined ? { pricesAsOf } : {}),
  };
}

/** Round to 1e-8 USD, the precision of the ledger columns. */
export function roundLedgerUsd(value: number): number {
  return Math.round(value * 100_000_000) / 100_000_000;
}

/**
 * The field every paid route and tool accepts: the most the caller agrees to
 * pay, normally the `maxUsd` of the estimate it showed. A request whose worst
 * case is above it is refused with `cost_above_max` before anything is sent.
 * Omitted: no ceiling from the caller (spend limits still apply).
 */
export const maxCostUsdInput = z.number().min(0).max(1_000_000).optional();

/**
 * What a paid request body carries: the ceiling the user confirmed, or, from
 * an owner who may not see amounts, only `confirmed`.
 */
export const paidConsentFields = {
  maxCostUsd: maxCostUsdInput,
  confirmed: z.boolean().optional(),
};
