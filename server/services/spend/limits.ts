import * as projectSpendLimitRepo from "#server/repositories/project-spend-limit.repo";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import { getCheckedInstanceSettings } from "#server/services/settings/instance-settings";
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
  /**
   * Limits whose stored value is not valid. They read as "no limit", which
   * would let spending through unchecked, so ad-hoc requests treat them as
   * reached (`firstExceeded`). Scheduled work is not stopped by a data error.
   */
  invalidLimits: ReadonlySet<SpendScope>;
};

const SCOPE_OF_LIMIT_KEY: Partial<Record<string, SpendScope>> = {
  "spend.instanceDailyUsd": "instance_day",
  "spend.instanceMonthlyUsd": "instance_month",
  "spend.projectMonthlyDefaultUsd": "project_month",
};

export async function loadSpendSettings(): Promise<SpendSettings> {
  const { values, invalid } = await getCheckedInstanceSettings();
  const invalidLimits = new Set<SpendScope>();
  for (const key of invalid) {
    const scope = SCOPE_OF_LIMIT_KEY[key];
    if (scope) invalidLimits.add(scope);
  }
  return {
    invalidLimits,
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
  /** The instance default this project falls back to is stored invalid. */
  defaultInvalid?: boolean;
};

/**
 * Effective monthly limit of each project: its own row (a value, or null for
 * "unlimited"), else the instance default.
 */
export async function resolveProjectLimits(
  projectIds: number[],
  defaultUsd: number | null,
  defaultInvalid = false,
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
        ...(defaultInvalid ? { defaultInvalid: true } : {}),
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

/**
 * Spent plus open reservations, per the rules in the header. Both are read in
 * one statement: a settle that commits between two reads would close the
 * reservation and book the spend, and the money would count in neither.
 */
export async function loadCommitted(
  projectIds: number[],
  now: Date,
): Promise<Committed> {
  const snapshot = await spendReservationRepo.readCommittedSnapshot(
    projectIds,
    spendPeriods(now),
    now,
  );
  const projectMonth = new Map<number, number>();
  for (const projectId of projectIds) {
    projectMonth.set(projectId, snapshot.projectMonth.get(projectId) ?? 0);
  }
  return {
    projectMonth,
    instanceDay: snapshot.instanceDay,
    instanceMonth: snapshot.instanceMonth,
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
  invalidScopes: ReadonlySet<SpendScope> = new Set(),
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
    // An invalid stored limit is not "no limit": ad-hoc spend is refused until
    // an admin fixes it.
    if (klass === "adhoc" && invalidScopes.has(scope) && limit === null) {
      return new SpendLimitReachedError(
        scope,
        0,
        roundLedgerUsd(committedUsd),
        roundLedgerUsd(requestedUsd),
        klass,
      );
    }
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
