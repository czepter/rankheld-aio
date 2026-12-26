import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as budgetLockRepo from "#server/repositories/budget-lock.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";
import {
  evaluateMeasurementQuota,
  MEASUREMENT_QUOTA_EXCEEDED_CODE,
  TRANSFER_QUOTA_EXCEEDED_CODE,
  usedWeeklyMeasurements,
  weeklyMeasurements,
  type AccountMeasurementQuota,
  type MeasurementQuota,
  type MeasurementQuotaCheck,
} from "~~/shared/utils/measurement-quota";
import { roleHasCapability } from "~~/shared/utils/project-capabilities";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

/**
 * Weekly measurement quota of the account that owns a project. Unlike the
 * monthly budget it is enforced: a write that would raise the owner's usage
 * above it is refused. Whoever acts, the quota is the OWNER's.
 *
 * An account without a quota costs one lookup and nothing else.
 */

export type QuotaRowPatch = {
  active?: boolean;
  fetchFrequency?: SerpFetchFrequency;
};

/** What a write is about to do to one project's trackings. */
export type QuotaChange =
  /** New rows that start active on this cadence. */
  | { add: number; fetchFrequency: string }
  /** `patch` applied to the project's rows with these cuids; others are ignored. */
  | { cuids: ReadonlySet<string>; patch: QuotaRowPatch };

async function findLimit(userId: string): Promise<number | null> {
  return (await quotaRepo.findByUserId(userId))?.weeklyMeasurements ?? null;
}

async function usedBy(userId: string): Promise<number> {
  return usedWeeklyMeasurements(
    await trackedKeywordRepo.listQuotaRowsByOwner(userId),
  );
}

export async function getMeasurementQuota(
  userId: string,
): Promise<MeasurementQuota | null> {
  const limit = await findLimit(userId);
  if (limit === null) return null;
  return { limit, used: await usedBy(userId) };
}

/**
 * The owner's quota as a member of the project may see it: it counts their
 * other projects too, so only roles that can spend get it.
 */
export async function getProjectMeasurementQuota(
  userId: string,
  projectCuid: string,
): Promise<MeasurementQuota | null> {
  const access = await projectRepo.findAccessByCuid(projectCuid, userId);
  if (!access || !roleHasCapability(access.role, "project.spend")) return null;
  return getMeasurementQuota(access.project.userId);
}

/** Effect of `change` on the owner's quota; `null` when they have none. */
export async function checkMeasurementQuota(
  projectId: number,
  /** Built only when the owner has a quota, so the common path stays cheap. */
  change: () => QuotaChange | Promise<QuotaChange>,
): Promise<MeasurementQuotaCheck | null> {
  const owner = (await projectRepo.findTrackingContextById(projectId))?.userId;
  if (!owner) return null;
  const limit = await findLimit(owner);
  if (limit === null) return null;

  const applied = await change();
  const rows = await trackedKeywordRepo.listQuotaRowsByOwner(owner);
  const before = usedWeeklyMeasurements(rows);
  let rise: number;
  if ("add" in applied) {
    rise = applied.add * weeklyMeasurements(applied.fetchFrequency);
  } else {
    const selected = rows.filter(
      (row) => row.projectId === projectId && applied.cuids.has(row.cuid),
    );
    const patched = selected.map((row) => ({
      active: applied.patch.active ?? row.active,
      fetchFrequency: applied.patch.fetchFrequency ?? row.fetchFrequency,
    }));
    rise = usedWeeklyMeasurements(patched) - usedWeeklyMeasurements(selected);
  }
  return evaluateMeasurementQuota(limit, before, before + rise);
}

/**
 * Refuses a write the owner's quota cannot take. Call inside `withOwnerLock`,
 * before the first write.
 */
export async function assertMeasurementQuota(
  projectId: number,
  change: () => QuotaChange | Promise<QuotaChange>,
): Promise<void> {
  const check = await checkMeasurementQuota(projectId, change);
  if (!check?.exceeds) return;
  const { used, requested, limit, free } = check;
  throw new ServiceError(409, "The weekly measurement quota is exceeded", {
    code: MEASUREMENT_QUOTA_EXCEEDED_CODE,
    used,
    requested,
    limit,
    free,
  });
}

/**
 * For a project that has just been handed to `userId`, inside that
 * transaction: refuses when the project's usage does not fit their quota. No
 * numbers, the previous owner must not learn the recipient's usage.
 */
export async function assertTransferredProjectFits(
  projectId: number,
  userId: string,
): Promise<void> {
  const limit = await findLimit(userId);
  if (limit === null) return;
  const rows = await trackedKeywordRepo.listQuotaRowsByOwner(userId);
  const after = usedWeeklyMeasurements(rows);
  const before =
    after -
    usedWeeklyMeasurements(rows.filter((row) => row.projectId === projectId));
  if (!evaluateMeasurementQuota(limit, before, after).exceeds) return;
  throw new ServiceError(409, "The new owner's quota cannot take the project", {
    code: TRANSFER_QUOTA_EXCEEDED_CODE,
  });
}

async function assertUserExists(userId: string): Promise<void> {
  if (!(await userRepo.findById(userId))) {
    throw new ServiceError(404, "User not found");
  }
}

/** Admin view of one account. The caller checks the admin session. */
export async function getAccountMeasurementQuota(
  userId: string,
): Promise<AccountMeasurementQuota> {
  await assertUserExists(userId);
  return {
    weeklyMeasurements: await findLimit(userId),
    used: await usedBy(userId),
  };
}

/** Sets or clears one account's quota. Lowering it never touches keywords. */
export async function setAccountMeasurementQuota(
  adminId: string,
  userId: string,
  limit: number | null,
): Promise<AccountMeasurementQuota> {
  await assertUserExists(userId);
  // The owner lock: a write that is being checked finishes against the old value.
  await budgetLockRepo.withOwnerBudgetLock(userId, () =>
    limit === null
      ? quotaRepo.removeWeeklyMeasurements(userId, adminId)
      : quotaRepo.upsertWeeklyMeasurements(userId, limit, adminId),
  );
  return getAccountMeasurementQuota(userId);
}
