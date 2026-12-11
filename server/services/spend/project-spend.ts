import * as projectSpendLimitRepo from "#server/repositories/project-spend-limit.repo";
import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import * as spendSkipRepo from "#server/repositories/spend-skip.repo";
import { asSystem } from "#server/services/context";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

import type { SpendScope } from "./errors";
import {
  loadSpendSettings,
  resolveProjectLimits,
  spendPeriods,
  type ProjectLimit,
} from "./limits";

/**
 * What a project owner sees of the limits (RANKH-43), and how an admin sets a
 * project's own limit.
 *
 * Owners never see instance amounts: an instance limit shows up as a state and
 * a scope, nothing else. Their own monthly total and limit show only while
 * `spend.ownersSeeAmounts` is on.
 */

/** From this share of the limit on, the state is `warning`. */
export const SPEND_WARNING_RATIO = 0.8;

/** A skip counts as current for this long after the run that made it. */
const SKIP_CURRENT_MS = 48 * 60 * 60 * 1000;

export type ProjectSpendState = "ok" | "warning" | "reached";

export type ProjectSpend = {
  state: ProjectSpendState;
  /** What the state is about, or null while it is `ok`. */
  scope: SpendScope | null;
  /** Null when the owners may not see amounts. */
  monthSpentUsd: number | null;
  /** Null when there is no limit, or when the owners may not see amounts. */
  monthLimitUsd: number | null;
  /** What was left out this month because of a limit. */
  skips: { feature: string; scope: SpendScope; units: number; since: string }[];
};

export async function getProjectSpend(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<ProjectSpend> {
  const project = await requireOwnedProject(userId, projectCuid);
  const { day, monthStart } = spendPeriods(now);
  const settings = await loadSpendSettings();
  const limits = await resolveProjectLimits(
    [project.id],
    settings.projectMonthlyDefaultUsd,
  );
  const limit = limits.get(project.id)?.limitUsd ?? null;

  const [charged, reserved, skipRows] = await Promise.all([
    providerCostRepo.sumChargedByProject([project.id], monthStart, day),
    spendReservationRepo.sumOpenReservedUsd([project.id], now),
    spendSkipRepo.listForProject(project.id, monthStart),
  ]);
  const spent = roundLedgerUsd(
    (charged.get(project.id) ?? 0) + (reserved.get(project.id) ?? 0),
  );

  const currentSkips = skipRows.filter(
    (row) => now.getTime() - row.lastAt.getTime() < SKIP_CURRENT_MS,
  );
  let state: ProjectSpendState = "ok";
  let scope: SpendScope | null = null;
  if (limit !== null && spent >= limit) {
    state = "reached";
    scope = "project_month";
  } else if (currentSkips.length > 0) {
    state = "reached";
    scope = currentSkips[0]!.scope as SpendScope;
  } else if (limit !== null && spent >= limit * SPEND_WARNING_RATIO) {
    state = "warning";
    scope = "project_month";
  }

  const showAmounts = settings.ownersSeeAmounts;
  return {
    state,
    scope,
    monthSpentUsd: showAmounts ? spent : null,
    monthLimitUsd: showAmounts ? limit : null,
    skips: skipRows.map((row) => ({
      feature: row.feature,
      scope: row.scope as SpendScope,
      units: row.units,
      since: row.firstAt.toISOString(),
    })),
  };
}

/** `"inherit"` removes the project's own row; a number or null is stored. */
export type ProjectLimitInput = number | null | "inherit";

export type ProjectLimitResult = {
  projectCuid: string;
  limit: ProjectLimit;
};

export async function setProjectSpendLimit(
  adminUserId: string,
  projectCuid: string,
  monthlyUsd: ProjectLimitInput,
): Promise<ProjectLimitResult> {
  const project = await requireOwnedProject(
    asSystem("admin:spend-limit"),
    projectCuid,
  );
  if (monthlyUsd === "inherit") {
    await projectSpendLimitRepo.remove(project.id);
  } else {
    await projectSpendLimitRepo.upsert(project.id, monthlyUsd, adminUserId);
  }
  const settings = await loadSpendSettings();
  const limits = await resolveProjectLimits(
    [project.id],
    settings.projectMonthlyDefaultUsd,
  );
  return {
    projectCuid,
    limit: limits.get(project.id) ?? { limitUsd: null, source: "none" },
  };
}
