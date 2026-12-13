import type { CostEstimate } from "~~/shared/utils/cost-estimate";
import { DOMAIN_RESEARCH_PRICES } from "~~/shared/utils/domain-research-prices";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";

/**
 * The price of one domain research request, apart from the gateway so it can be
 * used (and tested) without a database.
 *
 * One task plus every row asked for. The rows are asked for, not known, so the
 * expected price is the full page and the worst case is the same: a billed
 * answer is not retried.
 */
export function domainResearchEstimate(rows: number): CostEstimate {
  const usd = roundUsd(
    DOMAIN_RESEARCH_PRICES.taskUsd + DOMAIN_RESEARCH_PRICES.rowUsd * rows,
  );
  return {
    expectedUsd: usd,
    maxUsd: usd,
    units: 1,
    assumptions: [{ key: "labsRows", params: { rows } }],
    pricesAsOf: DOMAIN_RESEARCH_PRICES.asOf,
  };
}
