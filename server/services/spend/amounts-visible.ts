import { isSystemContext, type Actor } from "#server/services/context";
import { getInstanceSetting } from "#server/services/settings/instance-settings";

/**
 * Whether the caller may see what a paid thing cost, like the spend refusals:
 * a system actor (workers, the admin tools) always, every user only while
 * `spend.ownersSeeAmounts` is on, which it is not by default. An instance admin
 * using the product's pages is a user like any other; the admin area reads its
 * figures through its own routes. The research history uses this for the cost
 * of a search; an answer that may not show it carries `null`.
 */
export async function amountsVisibleTo(actor: Actor): Promise<boolean> {
  if (isSystemContext(actor)) return true;
  return getInstanceSetting("spend.ownersSeeAmounts");
}
