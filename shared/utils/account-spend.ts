/**
 * The monthly spend cap of an account. Error codes and the pure rules shared by
 * the server and the tests. No amounts are part of either error.
 */

/** A tracking write would push the planned rankings above the owner's cap. */
export const PLANNED_RANKINGS_OVER_LIMIT_CODE = "planned_rankings_over_limit";

/** The recipient's cap cannot take the transferred project's planned rankings. */
export const TRANSFER_SPEND_EXCEEDED_CODE = "transfer_spend_exceeded";

/**
 * A new SERP depth would push the account's planned rankings above its cap.
 * Only the operator sees it, so it carries the planned cost and the cap.
 */
export const SERP_DEPTH_OVER_LIMIT_CODE = "serp_depth_over_limit";

const EPSILON_USD = 1e-9;

/**
 * Whether a write raised the planned cost of a month above the cap. Lowering or
 * keeping it is always allowed, even while it is above the cap.
 */
export function plannedMonthExceeds(
  capUsd: number,
  beforeUsd: number,
  afterUsd: number,
): boolean {
  return afterUsd > beforeUsd + EPSILON_USD && afterUsd > capUsd + EPSILON_USD;
}
