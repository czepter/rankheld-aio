import { CostAboveMaxError } from "#server/services/provider/errors";
import {
  confirmRequired,
  confirmedCeiling,
  forOwner,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import type { CostEstimate } from "~~/shared/utils/cost-estimate";

/**
 * The one exception to `spend.ownersSeeAmounts` (decision of 2026-12-24): the
 * AI visibility shows its own cost in dollars to everyone, because a weekly
 * paid check is only agreed to knowingly with its price. It covers this
 * feature's estimates and its consent, nothing else. The project's limit, its
 * spend and what is left of it stay behind `amountsVisibleTo`, and spend limit
 * refusals stay as the spend guard words them.
 */
export const AI_VISIBILITY_OWN_COST_VISIBLE = true;

/**
 * The consent of an action that raises the cost. The amount is always shown
 * (`AI_VISIBILITY_OWN_COST_VISIBLE`), so the rule for visible amounts applies:
 * `maxCostUsd` of at least the estimate's worst case is required, `confirmed`
 * alone is not enough. Missing: 400 `confirm_required`; too low: 422
 * `cost_above_max`; both name this feature's amount. Returns the ceiling.
 */
export async function requireCostConsent(
  input: CostCeiling,
  estimate: Pick<CostEstimate, "expectedUsd" | "maxUsd">,
  message: string,
): Promise<number> {
  const visible = AI_VISIBILITY_OWN_COST_VISIBLE;
  const ceiling = confirmedCeiling(input, estimate, visible);
  if (ceiling === undefined) {
    throw confirmRequired(message, estimate, visible);
  }
  if (estimate.maxUsd > ceiling + 1e-9) {
    throw forOwner(new CostAboveMaxError(estimate.maxUsd, ceiling), visible);
  }
  return ceiling;
}
