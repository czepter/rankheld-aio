import type { Actor } from "#server/services/context";
import { CostAboveMaxError } from "#server/services/provider/errors";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  confirmRequired,
  confirmedCeiling,
  forOwner,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import type { CostEstimate } from "~~/shared/utils/cost-estimate";

/**
 * The consent of an action that raises the cost, by the rule of the other paid
 * actions (`confirmedCeiling`): a reader who sees amounts names a ceiling of at
 * least the estimate's worst case, one who does not confirms. Missing: 400
 * `confirm_required`; too low: 422 `cost_above_max`. Returns the ceiling.
 */
export async function requireCostConsent(
  actor: Actor,
  input: CostCeiling,
  estimate: Pick<CostEstimate, "expectedUsd" | "maxUsd">,
  message: string,
): Promise<number> {
  const visible = await amountsVisibleTo(actor);
  const ceiling = confirmedCeiling(input, estimate, visible);
  if (ceiling === undefined) {
    throw confirmRequired(message, estimate, visible);
  }
  if (estimate.maxUsd > ceiling + 1e-9) {
    throw forOwner(new CostAboveMaxError(estimate.maxUsd, ceiling), visible);
  }
  return ceiling;
}
