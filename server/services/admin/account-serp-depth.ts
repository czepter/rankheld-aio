/**
 * The operator's side of the SERP depth of one account. The route checks the
 * admin role.
 */
import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";
import {
  effectiveSerpDepth,
  instanceSerpDepth,
} from "#server/services/serp/depth";
import type { AccountSerpDepth } from "~~/shared/types/account-serp-depth";

async function assertUserExists(userId: string): Promise<void> {
  if (!(await userRepo.findById(userId))) {
    throw new ServiceError(404, "User not found");
  }
}

export async function getAccountSerpDepth(
  userId: string,
): Promise<AccountSerpDepth> {
  await assertUserExists(userId);
  const own = (await quotaRepo.findByUserId(userId))?.serpDepth ?? null;
  return {
    serpDepth: own,
    instanceSerpDepth: instanceSerpDepth(),
    effectiveSerpDepth: effectiveSerpDepth(own),
  };
}

/** Sets one account's own depth; null goes back to the instance value. */
export async function setAccountSerpDepth(
  adminId: string,
  userId: string,
  serpDepth: number | null,
): Promise<AccountSerpDepth> {
  await assertUserExists(userId);
  if (serpDepth === null) await quotaRepo.removeSerpDepth(userId, adminId);
  else await quotaRepo.upsertSerpDepth(userId, serpDepth, adminId);
  return getAccountSerpDepth(userId);
}
