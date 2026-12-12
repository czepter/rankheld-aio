import * as userRepo from "#server/repositories/user.repo";
import { isSystemContext, type Actor } from "#server/services/context";
import { getInstanceSetting } from "#server/services/settings/instance-settings";

/**
 * Whether the caller may see what a paid thing cost, like the spend refusals:
 * an instance admin and a system actor (workers, the admin tools) always, an
 * owner only while `spend.ownersSeeAmounts` is on. The research history uses
 * this for the cost of a search; an answer that may not show it carries `null`.
 */
export async function amountsVisibleTo(actor: Actor): Promise<boolean> {
  if (isSystemContext(actor)) return true;
  if ((await userRepo.findById(actor))?.role === "admin") return true;
  return getInstanceSetting("spend.ownersSeeAmounts");
}
