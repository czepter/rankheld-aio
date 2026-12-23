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
 * - The account cap counts what the projects of one owner were charged this UTC
 *   month (`account_spend_daily`) plus their open reservations. It keeps the
 *   expected cost of the planned rankings free (`planned-rankings.ts`); the
 *   ad-hoc ceiling does not apply to it.
 * - Instance limits count the provider's ACTUAL cost (`provider_actual_daily`,
 *   all scopes) of the UTC day or month plus open worst-case reservations of
 *   the provider cost. A task shared by several projects counts once there.
 * - A reservation older than its expiry is ignored.
 */

/** How long an open reservation counts before it is ignored (and swept). */
export const RESERVATION_TTL_MS = 15 * 60 * 1000;

export const EPSILON = 1e-9;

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

/** The first day of the next UTC month, `YYYY-MM-DD`. */
export function nextMonthStart(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
}

export type Committed = {
  projectMonth: Map<number, number>;
  accountMonth: Map<string, number>;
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
  ownerIds: readonly string[] = [],
): Promise<Committed> {
  const snapshot = await spendReservationRepo.readCommittedSnapshot(
    projectIds,
    spendPeriods(now),
    now,
    ownerIds,
  );
  const accountMonth = new Map<string, number>();
  for (const ownerId of ownerIds) {
    accountMonth.set(ownerId, snapshot.accountMonth.get(ownerId) ?? 0);
  }
  const projectMonth = new Map<number, number>();
  for (const projectId of projectIds) {
    projectMonth.set(projectId, snapshot.projectMonth.get(projectId) ?? 0);
  }
  return {
    projectMonth,
    accountMonth,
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

/** The owner's cap as it applies to one request that is not a planned ranking. */
export type AccountCheck = {
  capUsd: number;
  committedUsd: number;
  requestedUsd: number;
  /** Expected cost of the planned rankings still to come this month. */
  remainingPlannedUsd: number;
  resumesOn: string | null;
};

/**
 * Whether the request fits into what the account cap leaves free of the planned
 * rankings. The full cap applies: no ad-hoc ceiling.
 */
function accountRefusal(
  account: AccountCheck,
  klass: "scheduled" | "adhoc",
): SpendLimitReachedError | null {
  const { capUsd, committedUsd, requestedUsd } = account;
  if (
    committedUsd + requestedUsd <=
    capUsd - account.remainingPlannedUsd + EPSILON
  ) {
    return null;
  }
  return new SpendLimitReachedError(
    "account_month",
    roundLedgerUsd(capUsd),
    roundLedgerUsd(committedUsd),
    roundLedgerUsd(requestedUsd),
    klass,
    "none",
    account.resumesOn,
  );
}

/**
 * The first limit the request would pass, or null. Order: project, account,
 * day, month.
 */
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
  account: AccountCheck | null = null,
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
    if (scope === "instance_day" && account) {
      const refusal = accountRefusal(account, klass);
      if (refusal) return refusal;
    }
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
