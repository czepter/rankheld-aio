import * as budgetLockRepo from "#server/repositories/budget-lock.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { getAccountTrackingSettings } from "#server/services/account/tracking-settings";
import { ServiceError } from "#server/services/errors";
import {
  evaluateSerpBudget,
  SERP_BUDGET_EXCEEDED_CODE,
  type SerpBudgetCheck,
} from "~~/shared/utils/account-tracking";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import {
  forecastFromRows,
  listForecastRowsByProject,
  type ForecastRow,
} from "./forecast";

/**
 * Monthly SERP budget of the account that owns a project.
 *
 * The budget is compared against the typical forecast summed over every
 * project the owner has. It only gates changes that raise the forecast
 * (new keywords, reactivation, a faster cadence); changes that keep or lower
 * it are always allowed, even when the account is already over its limit.
 *
 * Whose budget: always the project's OWNER, looked up from the project id.
 * The write paths take a project id, not an actor, so every caller — request
 * handlers, MCP tools, workers under `asSystem` — is held to the same limit,
 * and nobody can spend an owner's budget by acting on their project. The one
 * deliberate exception is the admin toggle `updateTrackedKeywordActive`,
 * which is an operator override and does not check.
 */

/** A change to one project's tracking rows. */
export type RowsChange = (rows: ForecastRow[]) => ForecastRow[];

/**
 * Runs a budget check and the write that follows it as one unit per owner:
 * concurrent adds or raises for the same account queue up, so each check sees
 * the previous write. A project without an owner runs `fn` unlocked.
 */
export async function withBudgetLock<T>(
  projectId: number,
  fn: () => Promise<T>,
  context?: { userId: string },
): Promise<T> {
  const userId =
    context?.userId ??
    (await projectRepo.findTrackingContextById(projectId))?.userId;
  if (!userId) return fn();
  return budgetLockRepo.withOwnerBudgetLock(userId, fn);
}

/**
 * Budget effect of `change` on `projectId`. Returns `null` when the owner has
 * no limit (the common case: one property read, nothing else).
 */
export async function checkSerpBudget(
  projectId: number,
  /**
   * Built only when the owner has a limit, so the common path stays cheap.
   * Returns `null` when the change cannot raise the cost: nothing to check.
   */
  change: () => RowsChange | null | Promise<RowsChange | null>,
  context?: { userId: string },
): Promise<SerpBudgetCheck | null> {
  const userId =
    context?.userId ??
    (await projectRepo.findTrackingContextById(projectId))?.userId;
  if (!userId) return null;

  const { monthlyBudgetUsd } = await getAccountTrackingSettings(userId);
  if (monthlyBudgetUsd === null) return null;

  const apply = await change();
  if (!apply) return null;

  const ownedIds = (await projectRepo.listByUser(userId)).map((p) => p.id);
  if (!ownedIds.includes(projectId)) ownedIds.push(projectId);
  const rowsByProject = await listForecastRowsByProject(ownedIds);

  let before = 0;
  for (const rows of rowsByProject.values()) {
    before += forecastFromRows(rows).total.typicalUsd;
  }
  const current = rowsByProject.get(projectId) ?? [];
  const after =
    before -
    forecastFromRows(current).total.typicalUsd +
    forecastFromRows(apply(current)).total.typicalUsd;

  return evaluateSerpBudget(monthlyBudgetUsd, before, after);
}

export function assertWithinBudget(check: SerpBudgetCheck | null): void {
  if (!check?.exceeds) return;
  throw new ServiceError(409, "Monthly SERP budget exceeded", {
    code: SERP_BUDGET_EXCEEDED_CODE,
    limitUsd: check.limitUsd,
    forecastBeforeUsd: check.forecastBeforeUsd,
    forecastAfterUsd: check.forecastAfterUsd,
  });
}

const FREQUENCY_RANK: Record<SerpFetchFrequency, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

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

/**
 * Whether `patch` could raise the cost of a row in this state. A cheap
 * pre-filter so pausing, regrouping and no-op writes never query anything.
 */
export function patchCanRaiseCost(
  row: { active: boolean; fetchFrequency: string },
  patch: RowPatch,
): boolean {
  const activeAfter = patch.active ?? row.active;
  if (!activeAfter) return false;
  if (!row.active) return true;
  const from = SERP_FETCH_FREQUENCIES.find((f) => f === row.fetchFrequency);
  if (patch.fetchFrequency === undefined || from === undefined) return false;
  return FREQUENCY_RANK[patch.fetchFrequency] > FREQUENCY_RANK[from];
}
