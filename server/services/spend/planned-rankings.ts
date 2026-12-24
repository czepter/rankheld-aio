import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { PlannedRankingRow } from "#server/repositories/tracked-keyword.repo";
import { ServiceError } from "#server/services/errors";
import { effectiveSerpDepth } from "#server/services/serp/depth";
import {
  frequencyOrMedium,
  monthlyRangeFor,
} from "#server/services/serp/forecast";
import {
  PLANNED_RANKINGS_OVER_LIMIT_CODE,
  TRANSFER_SPEND_EXCEEDED_CODE,
  plannedMonthExceeds,
} from "~~/shared/utils/account-spend";
import {
  hasSerpOperator,
  serpTaskUsd,
} from "~~/shared/utils/serp-cost-estimate";
import { remainingScheduledRuns } from "~~/shared/utils/serp-fetch-frequency";

/**
 * What the scheduled rank checks of an account are expected to cost. Each
 * tracker pays the full price of every post of its unit, the same split the
 * ledger books, at the depth of the project's owner (RANKH-106).
 */

const taskUsd = (
  row: Pick<PlannedRankingRow, "normalizedKeyword" | "serpDepth">,
) =>
  serpTaskUsd({
    depth: effectiveSerpDepth(row.serpDepth),
    hasOperator: hasSerpOperator(row.normalizedKeyword),
  });

/** One tracking's still outstanding scheduled cost this month. */
export function pendingUsd(
  row: PlannedRankingRow,
  lastEnqueuedAt: Date | null,
  now: Date,
): number {
  return (
    remainingScheduledRuns({
      fetchFrequency: frequencyOrMedium(row.fetchFrequency),
      lastEnqueuedAt,
      now,
    }) * taskUsd(row)
  );
}

/** Expected cost of the scheduled posts still to come this month, no retries. */
export function remainingPlannedUsd(
  rows: readonly PlannedRankingRow[],
  now: Date,
): number {
  return rows.reduce(
    (sum, row) => sum + pendingUsd(row, row.lastEnqueuedAt, now),
    0,
  );
}

/** Expected cost of a full month of these trackings. */
export function plannedMonthUsd(rows: readonly PlannedRankingRow[]): number {
  return rows.reduce(
    (sum, row) =>
      sum +
      monthlyRangeFor(
        row.normalizedKeyword,
        frequencyOrMedium(row.fetchFrequency),
        effectiveSerpDepth(row.serpDepth),
      ).typicalUsd,
    0,
  );
}

export async function listPlannedRows(
  ownerIds: readonly string[],
): Promise<PlannedRankingRow[]> {
  return trackedKeywordRepo.listPlannedRankingRows(ownerIds);
}

/** The account's spend cap, or null when there is none. */
export async function accountCapOf(userId: string): Promise<number | null> {
  return (await quotaRepo.findByUserId(userId))?.monthlySpendUsd ?? null;
}

/**
 * Runs a tracking write and refuses it, by throwing inside the caller's
 * transaction, when it raises the planned month above the owner's cap.
 */
export async function keepingPlannedWithinCap<T>(
  userId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const cap = await accountCapOf(userId);
  if (cap === null) return fn();
  const before = plannedMonthUsd(await listPlannedRows([userId]));
  const value = await fn();
  const after = plannedMonthUsd(await listPlannedRows([userId]));
  if (plannedMonthExceeds(cap, before, after)) {
    throw new ServiceError(409, "The planned rankings exceed the spend limit", {
      code: PLANNED_RANKINGS_OVER_LIMIT_CODE,
    });
  }
  return value;
}

/**
 * For a project that has just been handed to `userId`, inside that
 * transaction: refuses when their cap cannot take its planned rankings. No
 * numbers, the previous owner must not learn the recipient's usage.
 */
export async function assertTransferredProjectAffordable(
  projectId: number,
  userId: string,
): Promise<void> {
  const cap = await accountCapOf(userId);
  if (cap === null) return;
  const rows = await listPlannedRows([userId]);
  const own = plannedMonthUsd(
    rows.filter((row) => row.projectId === projectId),
  );
  if (own <= 0) return;
  if (
    !plannedMonthExceeds(
      cap,
      plannedMonthUsd(rows) - own,
      plannedMonthUsd(rows),
    )
  ) {
    return;
  }
  throw new ServiceError(
    409,
    "The new owner's spend limit cannot take the project",
    {
      code: TRANSFER_SPEND_EXCEEDED_CODE,
    },
  );
}
