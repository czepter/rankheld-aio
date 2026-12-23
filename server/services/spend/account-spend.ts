import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as budgetLockRepo from "#server/repositories/budget-lock.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";
import type { AccountSpendLimit } from "~~/shared/types/spend";

import { loadCommitted } from "./limits";
import {
  accountCapOf,
  listPlannedRows,
  plannedMonthUsd,
  remainingPlannedUsd,
} from "./planned-rankings";

/**
 * The monthly spend cap of an account (the owner of projects): where it stands
 * and how an admin sets it. No row, or a null value, means unlimited.
 */

export type AccountStanding = {
  limitUsd: number;
  /** Booked this month plus open reservations. */
  spentUsd: number;
  remainingPlannedUsd: number;
  /** What is neither spent nor kept for planned rankings; never below 0. */
  freeUsd: number;
  /** Expected cost of a full month of the planned rankings. */
  monthPlanUsd: number;
};

async function readUsage(ownerId: string, now: Date) {
  const [committed, rows] = await Promise.all([
    loadCommitted([], now, [ownerId]),
    listPlannedRows([ownerId]),
  ]);
  return {
    spentUsd: roundLedgerUsd(committed.accountMonth.get(ownerId) ?? 0),
    remainingPlannedUsd: roundLedgerUsd(remainingPlannedUsd(rows, now)),
    monthPlanUsd: roundLedgerUsd(plannedMonthUsd(rows)),
  };
}

/** Where a capped account stands this month, or null without a cap. */
export async function getAccountStanding(
  ownerId: string,
  now: Date = new Date(),
): Promise<AccountStanding | null> {
  const limitUsd = await accountCapOf(ownerId);
  if (limitUsd === null) return null;
  const usage = await readUsage(ownerId, now);
  return {
    limitUsd,
    ...usage,
    freeUsd: Math.max(
      0,
      roundLedgerUsd(limitUsd - usage.spentUsd - usage.remainingPlannedUsd),
    ),
  };
}

async function assertUserExists(userId: string): Promise<void> {
  if (!(await userRepo.findById(userId))) {
    throw new ServiceError(404, "User not found");
  }
}

/** Admin view of one account. The caller checks the admin session. */
export async function getAccountSpendLimit(
  userId: string,
  now: Date = new Date(),
): Promise<AccountSpendLimit> {
  await assertUserExists(userId);
  const { spentUsd, remainingPlannedUsd: planned } = await readUsage(
    userId,
    now,
  );
  return {
    monthlySpendUsd: await accountCapOf(userId),
    spentUsd,
    remainingPlannedUsd: planned,
  };
}

/** Sets or clears one account's cap. Lowering it never touches keywords. */
export async function setAccountSpendLimit(
  adminId: string,
  userId: string,
  limitUsd: number | null,
): Promise<AccountSpendLimit> {
  await assertUserExists(userId);
  // The owner lock: a write that is being checked finishes against the old value.
  await budgetLockRepo.withOwnerBudgetLock(userId, () =>
    limitUsd === null
      ? quotaRepo.removeMonthlySpend(userId, adminId)
      : quotaRepo.upsertMonthlySpend(userId, limitUsd, adminId),
  );
  return getAccountSpendLimit(userId);
}
