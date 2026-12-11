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
export type CostAssumption = {
  key: string;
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
