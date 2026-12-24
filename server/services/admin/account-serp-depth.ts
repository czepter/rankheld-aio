/**
 * The operator's side of the SERP depth of one account. The route checks the
 * admin role.
 */
import * as budgetLockRepo from "#server/repositories/budget-lock.repo";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";
import {
  effectiveSerpDepth,
  instanceSerpDepth,
} from "#server/services/serp/depth";
import {
  accountCapOf,
  listPlannedRows,
  plannedMonthUsd,
} from "#server/services/spend/planned-rankings";
import {
  plannedMonthExceeds,
  SERP_DEPTH_OVER_LIMIT_CODE,
} from "~~/shared/utils/account-spend";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";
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

/**
 * Sets one account's own depth; null goes back to the instance value.
 *
 * Refused (422) when the planned rankings of the account, priced at the new
 * depth, would rise above its monthly cap: the same plan as adding keywords
 * (`plannedMonthUsd`). Lowering is always allowed, also while the plan is
 * already over the cap, and an account without a cap is not checked.
 */
export async function setAccountSerpDepth(
  adminId: string,
  userId: string,
  serpDepth: number | null,
): Promise<AccountSerpDepth> {
  await assertUserExists(userId);
  // The owner lock: a keyword write being checked finishes against the old depth.
  await budgetLockRepo.withOwnerBudgetLock(userId, async () => {
    await assertPlanFitsCap(userId, serpDepth);
    if (serpDepth === null) await quotaRepo.removeSerpDepth(userId, adminId);
    else await quotaRepo.upsertSerpDepth(userId, serpDepth, adminId);
  });
  return getAccountSerpDepth(userId);
}

async function assertPlanFitsCap(
  userId: string,
  serpDepth: number | null,
): Promise<void> {
  const capUsd = await accountCapOf(userId);
  if (capUsd === null) return;
  const rows = await listPlannedRows([userId]);
  const beforeUsd = plannedMonthUsd(rows);
  const afterUsd = plannedMonthUsd(rows.map((row) => ({ ...row, serpDepth })));
  if (!plannedMonthExceeds(capUsd, beforeUsd, afterUsd)) return;
  throw new ServiceError(
    422,
    "The planned rankings at this depth exceed the spend limit",
    {
      code: SERP_DEPTH_OVER_LIMIT_CODE,
      plannedUsd: roundLedgerUsd(afterUsd),
      limitUsd: capUsd,
    },
  );
}
