import * as projectSpendLimitRepo from "#server/repositories/project-spend-limit.repo";
import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import { getInstanceSettings } from "#server/services/settings/instance-settings";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

import { SpendLimitReachedError, type SpendScope } from "./errors";

/**
 * Limits and what counts against them (RANKH-43).
 *
 * - Project limits count what the project was CHARGED this UTC month
 *   (`provider_cost_daily`) plus its open reservations.
 * - Instance limits count the provider's ACTUAL cost (`provider_actual_daily`,
 *   all scopes) of the UTC day or month plus open worst-case reservations of
 *   the provider cost. A task shared by several projects counts once there.
 * - A reservation older than its expiry is ignored.
 */

/** How long an open reservation counts before it is ignored (and swept). */
export const RESERVATION_TTL_MS = 15 * 60 * 1000;

const EPSILON = 1e-9;

export type SpendSettings = {
  instanceDailyUsd: number | null;
  instanceMonthlyUsd: number | null;
  projectMonthlyDefaultUsd: number | null;
  adhocCeilingPercent: number;
  ownersSeeAmounts: boolean;
};

export async function loadSpendSettings(): Promise<SpendSettings> {
  const values = await getInstanceSettings();
  return {
    instanceDailyUsd: values["spend.instanceDailyUsd"],
    instanceMonthlyUsd: values["spend.instanceMonthlyUsd"],
    projectMonthlyDefaultUsd: values["spend.projectMonthlyDefaultUsd"],
    adhocCeilingPercent: values["spend.adhocCeilingPercent"],
    ownersSeeAmounts: values["spend.ownersSeeAmounts"],
  };
}

export type SpendPeriods = { day: string; monthStart: string };

/** The UTC day and the first day of its UTC month. */
export function spendPeriods(now: Date): SpendPeriods {
  const day = now.toISOString().slice(0, 10);
  return { day, monthStart: `${day.slice(0, 8)}01` };
}

export type ProjectLimit = {
  limitUsd: number | null;
  /** `own` row, the instance `default`, or `none` (no limit anywhere). */
  source: "own" | "default" | "none";
};

/**
 * Effective monthly limit of each project: its own row (a value, or null for
 * "unlimited"), else the instance default.
 */
export async function resolveProjectLimits(
  projectIds: number[],
  defaultUsd: number | null,
): Promise<Map<number, ProjectLimit>> {
  const rows = await projectSpendLimitRepo.findByProjectIds(projectIds);
  const own = new Map(rows.map((row) => [row.projectId, row.monthlyUsd]));
  const result = new Map<number, ProjectLimit>();
  for (const projectId of projectIds) {
    if (own.has(projectId)) {
      const limitUsd = own.get(projectId) ?? null;
      result.set(projectId, {
        limitUsd,
        source: limitUsd === null ? "none" : "own",
      });
    } else {
      result.set(projectId, {
        limitUsd: defaultUsd,
        source: defaultUsd === null ? "none" : "default",
      });
    }
  }
  return result;
}

export type Committed = {
  projectMonth: Map<number, number>;
  instanceDay: number;
  instanceMonth: number;
};

/** Spent plus open reservations, per the rules in the header. */
export async function loadCommitted(
  projectIds: number[],
  now: Date,
): Promise<Committed> {
  const { day, monthStart } = spendPeriods(now);
  const [charged, reservedByProject, actualDay, actualMonth, reservedActual] =
    await Promise.all([
      providerCostRepo.sumChargedByProject(projectIds, monthStart, day),
      spendReservationRepo.sumOpenReservedUsd(projectIds, now),
      providerCostRepo.sumActualTotal(day, day),
      providerCostRepo.sumActualTotal(monthStart, day),
      spendReservationRepo.sumOpenReservedActualUsd(now),
    ]);
  const projectMonth = new Map<number, number>();
  for (const projectId of projectIds) {
    projectMonth.set(
      projectId,
      (charged.get(projectId) ?? 0) + (reservedByProject.get(projectId) ?? 0),
    );
  }
  return {
    projectMonth,
    instanceDay: actualDay + reservedActual,
    instanceMonth: actualMonth + reservedActual,
  };
}

/**
 * The limit a request of class `klass` is held to: the full limit for
 * scheduled work, the ad-hoc ceiling share of it for everything else.
 */
export function effectiveLimit(
  limitUsd: number,
  klass: "scheduled" | "adhoc",
  ceilingPercent: number,
): number {
  return klass === "adhoc" ? (limitUsd * ceilingPercent) / 100 : limitUsd;
}

/** Whether `committed + requested` stays within the limit (after the ceiling). */
export function fits(
  committedUsd: number,
  requestedUsd: number,
  limitUsd: number | null,
  klass: "scheduled" | "adhoc",
  ceilingPercent: number,
): boolean {
  if (limitUsd === null) return true;
  return (
    committedUsd + requestedUsd <=
    effectiveLimit(limitUsd, klass, ceilingPercent) + EPSILON
  );
}

type LimitSet = {
  projectMonth: number | null;
  instanceDay: number | null;
  instanceMonth: number | null;
};

/** The first limit the request would pass, or null. Order: project, day, month. */
export function firstExceeded(
  committed: {
    projectMonth: number;
    instanceDay: number;
    instanceMonth: number;
  },
  requested: { projectUsd: number; actualUsd: number },
  limits: LimitSet,
  klass: "scheduled" | "adhoc",
  ceilingPercent: number,
): SpendLimitReachedError | null {
  const checks: [SpendScope, number | null, number, number][] = [
    [
      "project_month",
      limits.projectMonth,
      committed.projectMonth,
      requested.projectUsd,
    ],
    [
      "instance_day",
      limits.instanceDay,
      committed.instanceDay,
      requested.actualUsd,
    ],
    [
      "instance_month",
      limits.instanceMonth,
      committed.instanceMonth,
      requested.actualUsd,
    ],
  ];
  for (const [scope, limit, committedUsd, requestedUsd] of checks) {
    if (limit === null) continue;
    if (!fits(committedUsd, requestedUsd, limit, klass, ceilingPercent)) {
      return new SpendLimitReachedError(
        scope,
        roundLedgerUsd(effectiveLimit(limit, klass, ceilingPercent)),
        roundLedgerUsd(committedUsd),
        roundLedgerUsd(requestedUsd),
        klass,
      );
    }
  }
  return null;
}
