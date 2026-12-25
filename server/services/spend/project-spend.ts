import * as projectSpendLimitRepo from "#server/repositories/project-spend-limit.repo";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import * as spendSkipRepo from "#server/repositories/spend-skip.repo";
import type { SpendSkipRow } from "#server/repositories/spend-skip.repo";
import { asSystem } from "#server/services/context";
import { isActiveAdminUser } from "#server/services/mcp/admin-access";
import { requireProjectAccess } from "#server/services/projects/access";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";
import type {
  AdminLimitTarget,
  ProjectFeatureSpend,
  ProjectSpend,
  ProjectSpendState,
} from "~~/shared/types/spend";
import type { AccountCapReason } from "~~/shared/utils/account-tracking";

import type { SpendScope } from "./errors";
import { VOLUME_TASK_USD } from "~~/shared/utils/serp-cost-prices";
import { serpTaskUsd } from "~~/shared/utils/serp-cost-estimate";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import {
  effectiveSerpDepth,
  serpDepthOfProject,
} from "#server/services/serp/depth";

import { getAccountStanding, type AccountStanding } from "./account-spend";
import {
  EPSILON,
  fits,
  loadCommitted,
  loadSpendSettings,
  nextMonthStart,
  resolveProjectLimits,
  spendPeriods,
  type ProjectLimit,
  type SpendSettings,
} from "./limits";

/**
 * What a project owner sees of the limits (RANKH-43), and how an admin sets a
 * project's own limit.
 *
 * Owners never see instance amounts: an instance limit shows up as a state and
 * a scope, nothing else. Their own monthly total and limit show only while
 * `spend.ownersSeeAmounts` is on.
 */

export type { ProjectFeatureSpend, ProjectSpend, ProjectSpendState };

/** From this share of the limit on, the state is `warning`. */
export const SPEND_WARNING_RATIO = 0.8;

/**
 * The cheapest task a scheduled run could still post for an account of this
 * SERP depth. Once spent plus this price is over a limit, the guard skips
 * everything, so the owner is told the limit is reached although the total is a
 * little under it.
 */
export function smallestTaskUsd(depth: number): number {
  return Math.min(serpTaskUsd({ depth, hasOperator: false }), VOLUME_TASK_USD);
}

/**
 * Highest amount first. With amounts hidden the order follows the calls, so it
 * says nothing about the amounts.
 */
function featureEntries(
  rows: { feature: string; calls: number; usd: number }[],
  showAmounts: boolean,
): ProjectFeatureSpend[] {
  return rows
    .filter((row) => row.calls > 0 || row.usd !== 0)
    .sort(
      (a, b) =>
        (showAmounts ? b.usd - a.usd : 0) ||
        b.calls - a.calls ||
        a.feature.localeCompare(b.feature),
    )
    .map((row) => ({
      feature: row.feature,
      calls: row.calls,
      amountUsd: showAmounts ? roundLedgerUsd(row.usd) : null,
    }));
}

/** The first day of the next UTC month, or the next UTC day. */
function nextPeriodStart(now: Date, period: "month" | "day"): string {
  if (period === "month") return nextMonthStart(now);
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  )
    .toISOString()
    .slice(0, 10);
}

/**
 * The free part of the owner's cap: what a request other than a planned ranking
 * can still take. Used up when not even the smallest task fits. `resumesOn` is
 * null when a new month would be no different.
 */
export function accountFreeState(
  standing: AccountStanding,
  now: Date,
  /** The account's SERP depth. */
  depth: number,
): { usedUp: boolean; resumesOn: string | null } {
  const smallest = smallestTaskUsd(depth);
  const free =
    standing.limitUsd - standing.spentUsd - standing.remainingPlannedUsd;
  const fitsNextMonth =
    smallest <= standing.limitUsd - standing.monthPlanUsd + EPSILON;
  const usedUp = smallest > free + EPSILON;
  return {
    usedUp,
    resumesOn: usedUp && fitsNextMonth ? nextMonthStart(now) : null,
  };
}

/**
 * The owner's cap stops every task by its size, not by what was used: not even
 * the cheapest one fits an empty month (a cap of 0 $, or a few cents). The
 * wording "used up" would then be wrong, so the reader is told the limit is
 * too small. Only meaningful once the cap is the reached limit.
 *
 * `spentCounts` is for the owner, who also sees whether anything was used: a
 * cap that is reached by spending keeps the "used up" wording. A member must
 * not learn what the owner spent, so for them the size of the cap alone
 * decides, the same fact a refused request already tells them.
 */
export function accountCapTooSmall(
  account: AccountStanding | null,
  scope: SpendScope | null,
  depth: number,
  settings: SpendSettings,
  spentCounts: boolean,
): boolean {
  if (scope !== "account_month" || account === null) return false;
  return (
    capStopsEmptyMonth(account.limitUsd, depth, settings) &&
    (!spentCounts || account.spentUsd <= EPSILON)
  );
}

/**
 * Why the owner's cap stops new orders, decided once for the account's cost
 * page: its header and the notice under the table both read this, so they
 * cannot name two reasons or two dates. Null while the cap leaves room.
 *
 * - `tooSmall`: the cap is below the cheapest task and nothing was spent.
 * - `usedUp`: what was spent reached the cap (the guard skips the next
 *   scheduled task). It ends with the month, unless the cap is too small for
 *   any task: then `resumesOn` is null and only a higher cap helps.
 * - `planned`: the planned rankings fill the rest; they go on, new orders
 *   wait. Pausing keywords frees budget here.
 */
export function accountCapReason(
  standing: AccountStanding,
  now: Date,
  /** The account's SERP depth. */
  depth: number,
  settings: SpendSettings,
): AccountCapReason | null {
  const reached = !fits(
    standing.spentUsd,
    smallestTaskUsd(depth),
    standing.limitUsd,
    "scheduled",
    settings.adhocCeilingPercent,
  );
  if (reached) {
    const tooSmall = capStopsEmptyMonth(standing.limitUsd, depth, settings);
    return {
      kind: tooSmall && standing.spentUsd <= EPSILON ? "tooSmall" : "usedUp",
      resumesOn: tooSmall ? null : nextMonthStart(now),
    };
  }
  const free = accountFreeState(standing, now, depth);
  return free.usedUp ? { kind: "planned", resumesOn: free.resumesOn } : null;
}

/**
 * Not even the cheapest task fits a month of this cap with nothing spent: it
 * is smaller than the work, so neither waiting for a new month nor pausing
 * keywords frees anything. Only a higher cap does.
 */
export function capStopsEmptyMonth(
  limitUsd: number,
  depth: number,
  settings: SpendSettings,
): boolean {
  return !fits(
    0,
    smallestTaskUsd(depth),
    limitUsd,
    "scheduled",
    settings.adhocCeilingPercent,
  );
}

/** A limit of a project's own owner, as opposed to the instance's. */
export type FreeLimit = "project" | "account";

/**
 * The room left this month for a request that is not a planned ranking, in
 * whichever limit leaves less: the project's (full limit minus spent) or the
 * owner's cap (`AccountStanding.freeUsd`, as the guard counts it). Equal room
 * counts as the project's. Both null when neither applies.
 */
export function freeInLimits(
  projectLimitUsd: number | null,
  projectSpentUsd: number,
  account: AccountStanding | null,
): { freeUsd: number | null; limit: FreeLimit | null } {
  const projectFree =
    projectLimitUsd === null
      ? null
      : Math.max(0, roundLedgerUsd(projectLimitUsd - projectSpentUsd));
  const accountFree = account?.freeUsd ?? null;
  if (
    accountFree !== null &&
    (projectFree === null || accountFree < projectFree - EPSILON)
  ) {
    return { freeUsd: accountFree, limit: "account" };
  }
  return {
    freeUsd: projectFree,
    limit: projectFree === null ? null : "project",
  };
}

/**
 * Which limit stops the next scheduled task of a project, and when it ends by
 * waiting. `scope` is null when none does. Order: project, account, day, month.
 */
function reachedLimit(
  spentUsd: number,
  projectLimitUsd: number | null,
  instance: { instanceDay: number; instanceMonth: number },
  settings: SpendSettings,
  now: Date,
  /** The owner's cap and what counts against it; null without a cap. */
  account: AccountStanding | null,
  /** The SERP depth of the project's owner. */
  depth: number,
): { scope: SpendScope | null; endsOn: string | null } {
  // Reached means the guard skips the next scheduled task: the limit is
  // measured against what the cheapest task would add, like the guard does.
  const blocks = (committedUsd: number, limitUsd: number | null) =>
    !fits(
      committedUsd,
      smallestTaskUsd(depth),
      limitUsd,
      "scheduled",
      settings.adhocCeilingPercent,
    );
  const reached = (
    [
      ["project_month", spentUsd, projectLimitUsd, "month"],
      // Planned rankings may use the whole cap.
      [
        "account_month",
        account?.spentUsd ?? 0,
        account?.limitUsd ?? null,
        "month",
      ],
      ["instance_day", instance.instanceDay, settings.instanceDailyUsd, "day"],
      [
        "instance_month",
        instance.instanceMonth,
        settings.instanceMonthlyUsd,
        "month",
      ],
    ] as const
  ).filter(([, committedUsd, limitUsd]) => blocks(committedUsd, limitUsd));
  // A limit that no task fits under never ends by waiting.
  const ends =
    reached.length > 0 &&
    !reached.some(([, , limitUsd]) => blocks(0, limitUsd));
  const monthly = reached.some(([, , , length]) => length === "month");
  return {
    scope: reached[0]?.[0] ?? null,
    endsOn: ends ? nextPeriodStart(now, monthly ? "month" : "day") : null,
  };
}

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
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const period = spendPeriods(now);
  const settings = await loadSpendSettings();
  const limits = await resolveProjectLimits(
    [project.id],
    settings.projectMonthlyDefaultUsd,
  );
  const limit = limits.get(project.id)?.limitUsd ?? null;
  const limitSource = limits.get(project.id)?.source ?? "none";

  // The project's total comes from the same read as its parts. `committed`
  // only supplies the instance sums, which never leave this function.
  const [committed, featureRows, skipRows, account] = await Promise.all([
    loadCommitted([], now),
    spendReservationRepo.readProjectMonthByFeature(project.id, period, now),
    spendSkipRepo.listForProject(project.id, period.monthStart),
    getAccountStanding(project.userId, now),
  ]);
  const spent = roundLedgerUsd(
    featureRows.reduce((sum, row) => sum + row.usd, 0),
  );

  // The state follows today's numbers: a raised limit or a new day clears it
  // at once. The skip rows are history (what was left out), not the state.
  let state: ProjectSpendState = "ok";
  const ceiling = settings.adhocCeilingPercent;
  const depth = await serpDepthOfProject(project.id);
  const reached = reachedLimit(
    spent,
    limit,
    committed,
    settings,
    now,
    account,
    depth,
  );
  const free = account === null ? null : accountFreeState(account, now, depth);
  let scope = reached.scope;
  if (scope) {
    state = "reached";
  } else if (limit !== null && spent >= limit * SPEND_WARNING_RATIO) {
    state = "warning";
    scope = "project_month";
  }

  const showAmounts = settings.ownersSeeAmounts;
  const room = freeInLimits(limit, spent, account);
  // Decided from the signed-in user's role in the database, never from the
  // request: only an admin learns which limit binds and whose account it is.
  const adminLimit: AdminLimitTarget | null = (await isActiveAdminUser(userId))
    ? {
        binding: bindingLimit(reached.scope, !!free?.usedUp, state),
        ownerId: project.userId,
      }
    : null;
  // The cap is the owner's own: a member learns neither that it binds nor what
  // it leaves. They read the project's limit as the one that applies, without
  // a free amount, since the true one would give the cap away.
  const foreignCap = room.limit === "account" && project.userId !== userId;
  const freeLimit = foreignCap
    ? limit === null
      ? null
      : "project"
    : room.limit;
  return {
    state,
    scope,
    month: period.day.slice(0, 7),
    limitEndsOn: reached.endsOn,
    monthSpentUsd: showAmounts ? spent : null,
    monthLimitUsd: showAmounts ? limit : null,
    monthFreeUsd: showAmounts && !foreignCap ? room.freeUsd : null,
    freeLimit,
    limitSource,
    adhocCeilingPercent: ceiling,
    features: featureEntries(featureRows, showAmounts),
    // Once the whole cap is reached the state above says so.
    accountFreeUsedUp:
      free?.usedUp && reached.scope !== "account_month"
        ? { resumesOn: free.resumesOn }
        : null,
    accountTooSmall: accountCapTooSmall(
      account,
      reached.scope,
      depth,
      settings,
      project.userId === userId,
    ),
    skips: mergeSkips(skipRows),
    ...(adminLimit ? { adminLimit } : {}),
  };
}

/**
 * The limit an admin would have to raise, see `AdminLimitTarget`: only one
 * that stops something. A cap that merely leaves less room is not named, as
 * nothing needs changing there.
 */
function bindingLimit(
  scope: SpendScope | null,
  accountFreeUsedUp: boolean,
  state: ProjectSpendState,
): AdminLimitTarget["binding"] {
  if (scope === "account_month") return "account";
  if (scope === "project_month") return "project";
  if (scope === "instance_day" || scope === "instance_month") return "instance";
  if (accountFreeUsedUp) return "account";
  if (state === "warning") return "project";
  return null;
}

/** One project's running month, as the account overview shows it. */
export type ProjectMonthSummary = {
  /** Charged plus open reservations: the figure `getProjectSpend` shows. */
  spentUsd: number;
  calls: number;
  limit: ProjectLimit;
  /** Which of the owner's two limits leaves less room, see `freeInLimits`. */
  freeLimit: FreeLimit | null;
  /** A limit stops the next scheduled task: the project's or the instance's. */
  reached: boolean;
  /** Which one, the project's first; null while none does. */
  reachedScope: SpendScope | null;
  /** The owner's cap is the reached one and too small for any task. */
  accountTooSmall: boolean;
  /** When a reached limit ends by waiting, `YYYY-MM-DD`; else null. */
  endsOn: string | null;
};

/**
 * The running month of several projects, without any ownership check: the
 * caller passes the ids of projects it has already established as the user's,
 * and that account's standing when it has a cap.
 */
export async function getProjectMonthSummaries(
  projectIds: number[],
  now: Date = new Date(),
  account: AccountStanding | null = null,
): Promise<Map<number, ProjectMonthSummary>> {
  const period = spendPeriods(now);
  const settings = await loadSpendSettings();
  // `committed` only supplies the instance sums, which never leave this file.
  const [limits, committed, months, depths] = await Promise.all([
    resolveProjectLimits(projectIds, settings.projectMonthlyDefaultUsd),
    loadCommitted([], now),
    spendReservationRepo.readProjectMonthTotals(projectIds, period, now),
    quotaRepo.findSerpDepthByProjectIds(projectIds),
  ]);
  return new Map(
    projectIds.map((projectId) => {
      const month = months.get(projectId);
      const spentUsd = roundLedgerUsd(month?.usd ?? 0);
      const limit = limits.get(projectId) ?? {
        limitUsd: null,
        source: "none" as const,
      };
      const reached = reachedLimit(
        spentUsd,
        limit.limitUsd,
        committed,
        settings,
        now,
        account,
        effectiveSerpDepth(depths.get(projectId)),
      );
      const summary: ProjectMonthSummary = {
        spentUsd,
        calls: month?.calls ?? 0,
        limit,
        freeLimit: freeInLimits(limit.limitUsd, spentUsd, account).limit,
        reached: reached.scope !== null,
        reachedScope: reached.scope,
        accountTooSmall: accountCapTooSmall(
          account,
          reached.scope,
          effectiveSerpDepth(depths.get(projectId)),
          settings,
          true,
        ),
        endsOn: reached.endsOn,
      };
      return [projectId, summary] as const;
    }),
  );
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
  const project = await requireProjectAccess(
    asSystem("admin:spend-limit"),
    projectCuid,
    "project.spend",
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
