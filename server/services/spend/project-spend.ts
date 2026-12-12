import * as projectSpendLimitRepo from "#server/repositories/project-spend-limit.repo";
import * as spendSkipRepo from "#server/repositories/spend-skip.repo";
import type { SpendSkipRow } from "#server/repositories/spend-skip.repo";
import { asSystem } from "#server/services/context";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

import type { SpendScope } from "./errors";
import { VOLUME_TASK_USD } from "~~/shared/utils/serp-cost-prices";
import { serpTaskUsd } from "~~/shared/utils/serp-cost-estimate";
import { DEFAULT_SERP_DEPTH } from "#server/services/serp/constants";

import {
  fits,
  loadCommitted,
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

/**
 * The cheapest task a scheduled run could still post. Once spent plus this
 * price is over a limit, the guard skips everything, so the owner is told the
 * limit is reached although the total is a little under it.
 */
export const SMALLEST_TASK_USD = Math.min(
  serpTaskUsd({ depth: DEFAULT_SERP_DEPTH, hasOperator: false }),
  VOLUME_TASK_USD,
);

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

/** One entry per feature and scope: daily skips of several days add up. */
function mergeSkips(rows: SpendSkipRow[]): ProjectSpend["skips"] {
  const merged = new Map<
    string,
    { feature: string; scope: SpendScope; units: number; first: Date }
  >();
  for (const row of rows) {
    const key = `${row.feature}:${row.scope}`;
    const entry = merged.get(key);
    if (entry) {
      entry.units += row.units;
      if (row.firstAt < entry.first) entry.first = row.firstAt;
    } else {
      merged.set(key, {
        feature: row.feature,
        scope: row.scope as SpendScope,
        units: row.units,
        first: row.firstAt,
      });
    }
  }
  return [...merged.values()].map((entry) => ({
    feature: entry.feature,
    scope: entry.scope,
    units: entry.units,
    since: entry.first.toISOString(),
  }));
}

export async function getProjectSpend(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<ProjectSpend> {
  const project = await requireOwnedProject(userId, projectCuid);
  const { monthStart } = spendPeriods(now);
  const settings = await loadSpendSettings();
  const limits = await resolveProjectLimits(
    [project.id],
    settings.projectMonthlyDefaultUsd,
  );
  const limit = limits.get(project.id)?.limitUsd ?? null;

  const [committed, skipRows] = await Promise.all([
    loadCommitted([project.id], now),
    spendSkipRepo.listForProject(project.id, monthStart),
  ]);
  const spent = roundLedgerUsd(committed.projectMonth.get(project.id) ?? 0);

  // The state follows today's numbers: a raised limit or a new day clears it
  // at once. The skip rows are history (what was left out), not the state.
  let state: ProjectSpendState = "ok";
  let scope: SpendScope | null = null;
  const ceiling = settings.adhocCeilingPercent;
  // Reached means the guard skips the next scheduled task: the limit is
  // measured against what the cheapest task would add, like the guard does.
  const blocks = (committedUsd: number, limitUsd: number | null) =>
    limitUsd !== null &&
    !fits(committedUsd, SMALLEST_TASK_USD, limitUsd, "scheduled", ceiling);
  if (blocks(spent, limit)) {
    state = "reached";
    scope = "project_month";
  } else if (blocks(committed.instanceDay, settings.instanceDailyUsd)) {
    state = "reached";
    scope = "instance_day";
  } else if (blocks(committed.instanceMonth, settings.instanceMonthlyUsd)) {
    state = "reached";
    scope = "instance_month";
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
    skips: mergeSkips(skipRows),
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
