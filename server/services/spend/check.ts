import { CostAboveMaxError } from "#server/services/provider/errors";
import type {
  SpendClass,
  SpendContext,
} from "#server/services/provider/spend-guard";
import type { CostEstimate } from "~~/shared/utils/cost-estimate";

import { spendGuard } from "./guard";

/**
 * Whether a request would pass its limits right now, without holding anything.
 * For work that runs later in a queue job (the first measurement of new
 * keywords): the route refuses with 402 before it creates anything, and the job
 * reserves again when it posts. Throws `cost_above_max` (422) when the
 * estimate's worst case is above the caller's `maxCostUsd`, then
 * `spend_limit_reached` (402) when a limit would be passed. Nothing to pay
 * (`maxUsd` 0) passes without a query.
 */
export async function checkSpend(
  ctx: SpendContext,
  estimate: Pick<CostEstimate, "maxUsd">,
  options: {
    maxCostUsd?: number;
    class?: SpendClass;
    /**
     * False for a preview that only asks whether something would fit: a
     * refusal then sends no limit mail and leaves the 100 % warning free for
     * the request that is really refused.
     */
    notify?: boolean;
  } = {},
): Promise<void> {
  if (estimate.maxUsd <= 0) return;
  if (
    options.maxCostUsd !== undefined &&
    estimate.maxUsd > options.maxCostUsd + 1e-9
  ) {
    throw new CostAboveMaxError(estimate.maxUsd, options.maxCostUsd);
  }
  await spendGuard.check(ctx, estimate, options.class ?? "adhoc", {
    notify: options.notify ?? true,
  });
}
