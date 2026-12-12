import type { CostEstimate } from "~~/shared/utils/cost-estimate";
import { BACKLINK_PRICES } from "~~/shared/utils/backlink-prices";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";

/**
 * The price of one backlinks request, apart from the gateway so it can be used
 * (and tested) without a database: one task plus every row of the answer.
 * Expected and worst case are the same, because a billed answer is never
 * repeated (`repeatable: false`). `rows` is the most the request can return.
 */
export function backlinkEstimate(rows: number): CostEstimate {
  const usd = roundUsd(BACKLINK_PRICES.taskUsd + BACKLINK_PRICES.rowUsd * rows);
  return {
    expectedUsd: usd,
    maxUsd: usd,
    units: 1,
    assumptions: [{ key: "backlinkRows", params: { rows } }],
    pricesAsOf: BACKLINK_PRICES.asOf,
  };
}

/** The status code the provider answers with when the account has not activated the backlinks product. */
export const BACKLINKS_NOT_ACTIVATED_STATUS = 40204;
