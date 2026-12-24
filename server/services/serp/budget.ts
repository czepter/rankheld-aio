import * as budgetLockRepo from "#server/repositories/budget-lock.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { getAccountTrackingSettings } from "#server/services/account/tracking-settings";
import { ServiceError } from "#server/services/errors";
import { keepingPlannedWithinCap } from "#server/services/spend/planned-rankings";
import {
  evaluateSerpBudget,
  type SerpBudgetCheck,
} from "~~/shared/utils/account-tracking";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import {
  forecastFromRows,
  listForecastRowsByProject,
  type ForecastRow,
} from "./forecast";
import { serpDepthOfAccount } from "./depth";

/**
 * Monthly SERP budget of the account that owns a project.
 *
 * The budget is planned, not enforced: it only warns, and only spend limits
 * stop a paid action. The estimates of adding and of bulk changes compare it
 * against the typical forecast summed over every project the owner has.
 *
 * Whose budget: always the project's OWNER, looked up from the project id.
 */

/** A change to one project's tracking rows. */
export type RowsChange = (rows: ForecastRow[]) => ForecastRow[];

/** How often a write follows a project that keeps changing hands. */
const OWNER_LOCK_ATTEMPTS = 3;

/**
 * Runs a tracking write as one unit per owner: concurrent adds or changes for
 * the same account queue up, each in one transaction, so the second sees what
 * the first wrote. A project without an owner runs `fn` unlocked.
 *
 * An owner with a spend cap cannot raise the planned rankings above it: such a
 * write is rolled back as a whole (`planned_rankings_over_limit`).
 */
export async function withOwnerLock<T>(
  projectId: number,
  fn: () => Promise<T>,
  context?: { userId: string },
): Promise<T> {
  const ownerOf = async () =>
    (await projectRepo.findTrackingContextById(projectId))?.userId;
  let userId = context?.userId ?? (await ownerOf());

  for (let attempt = 0; attempt < OWNER_LOCK_ATTEMPTS; attempt += 1) {
    if (!userId) return fn();
    const locked = userId;
    const outcome = await budgetLockRepo.withOwnerBudgetLock(
      locked,
      async () => {
        // A transfer may have committed while we waited: then this is the
        // wrong owner's lock, and `fn` must not run under it.
        const owner = await ownerOf();
        return owner === locked
          ? {
              moved: false as const,
              value: await keepingPlannedWithinCap(locked, fn),
            }
          : { moved: true as const, owner };
      },
    );
    if (!outcome.moved) return outcome.value;
    userId = outcome.owner;
  }
  throw new ServiceError(409, "The project has a new owner", {
    code: "owner_changed",
  });
}

/**
 * Budget effect of `change` on `projectId`. Returns `null` when the owner has
 * no limit (the common case: one property read, nothing else).
 */
export async function checkSerpBudget(
  projectId: number,
  /** Built only when the owner has a budget, so the common path stays cheap. */
  change: () => RowsChange | Promise<RowsChange>,
  context?: { userId: string },
): Promise<SerpBudgetCheck | null> {
  const userId =
    context?.userId ??
    (await projectRepo.findTrackingContextById(projectId))?.userId;
  if (!userId) return null;

  const { monthlyBudgetUsd } = await getAccountTrackingSettings(userId);
  if (monthlyBudgetUsd === null) return null;

  const apply = await change();

  const ownedIds = (await projectRepo.listOwnedByUser(userId)).map((p) => p.id);
  if (!ownedIds.includes(projectId)) ownedIds.push(projectId);
  const rowsByProject = await listForecastRowsByProject(ownedIds);

  // Every project of the owner costs at the owner's depth.
  const depth = await serpDepthOfAccount(userId);
  let before = 0;
  for (const rows of rowsByProject.values()) {
    before += forecastFromRows(rows, depth).total.typicalUsd;
  }
  const current = rowsByProject.get(projectId) ?? [];
  const after =
    before -
    forecastFromRows(current, depth).total.typicalUsd +
    forecastFromRows(apply(current), depth).total.typicalUsd;

  return evaluateSerpBudget(monthlyBudgetUsd, before, after);
}

/** Rows that become active tracked keywords of the given cadence. */
export function addRowsChange(
  keywords: readonly string[],
  unit: { locationCode: number; languageCode: string },
  fetchFrequency: SerpFetchFrequency,
): RowsChange {
  return (rows) => [
    ...rows,
    ...keywords.map((keyword, index) => ({
      cuid: `__new-${index}`,
      keyword,
      active: true,
      fetchFrequency,
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
    })),
  ];
}

export type RowPatch = {
  active?: boolean;
  fetchFrequency?: SerpFetchFrequency;
};

/** Applies `patch` to the rows whose cuid is selected. */
export function patchRowsChange(
  cuids: ReadonlySet<string>,
  patch: RowPatch,
): RowsChange {
  return (rows) =>
    rows.map((row) =>
      cuids.has(row.cuid)
        ? {
            ...row,
            active: patch.active ?? row.active,
            fetchFrequency: patch.fetchFrequency ?? row.fetchFrequency,
          }
        : row,
    );
}
