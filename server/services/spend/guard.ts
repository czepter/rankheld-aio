import { componentLogger } from "#server/infra/logger";
import * as accountDeletionRepo from "#server/repositories/account-deletion.repo";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import {
  registerDefaultSpendGuard,
  type SpendClass,
  type SpendContext,
  type SpendGuard,
  type SpendReservation,
  type SpendSettlement,
} from "#server/services/provider/spend-guard";
import {
  roundLedgerUsd,
  type CostEstimate,
} from "~~/shared/utils/cost-estimate";

import { SpendLimitReachedError, type SpendScope } from "./errors";
import {
  RESERVATION_TTL_MS,
  EPSILON,
  fits,
  firstExceeded,
  loadCommitted,
  loadSpendSettings,
  nextMonthStart,
  resolveProjectLimits,
  type AccountCheck,
} from "./limits";
import { notifyRefusal, notifyThresholds } from "./notify";
import {
  accountCapOf,
  listPlannedRows,
  pendingUsd,
  plannedMonthUsd,
  remainingPlannedUsd,
} from "./planned-rankings";

const log = componentLogger("spendGuard");

/**
 * The spend guard (RANKH-43): the implementation of the `SpendGuard` port the
 * gateway calls around every paid request.
 *
 * `reserve` runs in one transaction that first takes an instance-wide advisory
 * lock, reads the committed sums and inserts the reservation, so two parallel
 * requests can never both see the same remaining budget. When no limit applies
 * to a request (the state of a fresh instance) nothing is locked or stored.
 */

/** What a request holds: the project's worst-case charge and the worst-case provider cost. */
function reservedAmounts(ctx: SpendContext, maxUsd: number) {
  return {
    reservedUsd: ctx.projectId !== null ? maxUsd : 0,
    reservedActualUsd: maxUsd,
  };
}

async function projectLimitOf(
  projectId: number | null,
  defaultUsd: number | null,
  defaultInvalid: boolean,
): Promise<{ limitUsd: number | null; defaultInvalid: boolean }> {
  if (projectId === null) return { limitUsd: null, defaultInvalid: false };
  const limits = await resolveProjectLimits(
    [projectId],
    defaultUsd,
    defaultInvalid,
  );
  const limit = limits.get(projectId);
  return {
    limitUsd: limit?.limitUsd ?? null,
    defaultInvalid: limit?.defaultInvalid === true,
  };
}

/** The owner's cap and what counts against it; reads the forecast. */
async function accountCheckOf(
  ownerId: string,
  capUsd: number,
  committedUsd: number,
  requestedUsd: number,
  now: Date,
): Promise<AccountCheck> {
  const rows = await listPlannedRows([ownerId]);
  return {
    capUsd,
    committedUsd,
    requestedUsd,
    remainingPlannedUsd: remainingPlannedUsd(rows, now),
    // Waiting does not help when the planned month leaves no room for it.
    resumesOn:
      requestedUsd > capUsd - plannedMonthUsd(rows) + EPSILON
        ? null
        : nextMonthStart(now),
  };
}

async function evaluate(
  ctx: SpendContext,
  maxUsd: number,
  klass: SpendClass,
  now: Date,
): Promise<{ applies: boolean; error: SpendLimitReachedError | null }> {
  const settings = await loadSpendSettings();
  const project = await projectLimitOf(
    ctx.projectId,
    settings.projectMonthlyDefaultUsd,
    settings.invalidLimits.has("project_month"),
  );
  const limits = {
    projectMonth: project.limitUsd,
    instanceDay: settings.instanceDailyUsd,
    instanceMonth: settings.instanceMonthlyUsd,
  };
  const ownerId = ctx.projectId === null ? null : ctx.ownerId;
  const cap = ownerId === null ? null : await accountCapOf(ownerId);
  // A limit stored in an invalid form counts as set for ad-hoc requests.
  const invalidScopes = new Set(
    [...settings.invalidLimits].filter(
      (scope) => scope !== "project_month" || project.defaultInvalid,
    ),
  );
  if (
    limits.projectMonth === null &&
    limits.instanceDay === null &&
    limits.instanceMonth === null &&
    cap === null &&
    !(klass === "adhoc" && invalidScopes.size > 0)
  ) {
    return { applies: false, error: null };
  }
  const committed = await loadCommitted(
    ctx.projectId === null ? [] : [ctx.projectId],
    now,
    ownerId === null || cap === null ? [] : [ownerId],
  );
  const account =
    ownerId === null || cap === null
      ? null
      : await accountCheckOf(
          ownerId,
          cap,
          committed.accountMonth.get(ownerId) ?? 0,
          maxUsd,
          now,
        );
  return {
    applies: true,
    error: firstExceeded(
      {
        projectMonth:
          ctx.projectId === null
            ? 0
            : (committed.projectMonth.get(ctx.projectId) ?? 0),
        instanceDay: committed.instanceDay,
        instanceMonth: committed.instanceMonth,
      },
      { projectUsd: ctx.projectId === null ? 0 : maxUsd, actualUsd: maxUsd },
      limits,
      klass,
      settings.adhocCeilingPercent,
      invalidScopes,
      account,
    ),
  };
}

/** One unit of a rank-check batch: its provider cost and what each tracker would be charged. */
export type RankCheckItem = {
  unitId: number;
  /** Worst-case provider cost of the task; counts once against the instance limits. */
  actualUsd: number;
  /** Every active tracker with its own charge. */
  charges: { projectId: number; ownerId: string; chargedUsd: number }[];
};

export type RankCheckDecision = {
  unitId: number;
  /**
   * Whether the task may be posted: the instance limits hold and, when it has
   * trackers, at least one of them is within its limit. A task nobody tracks
   * (a search volume group for an untracked keyword) needs only the instance.
   */
  admitted: boolean;
  /** Projects that pay for the task. May be empty for an admitted untracked task. */
  payers: number[];
  /** Projects left out, with the limit that held them back. */
  refused: { projectId: number; scope: SpendScope }[];
  /** Set when an instance limit refused the whole unit. */
  instanceScope: SpendScope | null;
};

export type RankCheckReservation = {
  decisions: Map<number, RankCheckDecision>;
  /** Open reservations of this batch, one per paying project plus one without a project. */
  reservationIds: number[];
  projectReservations: Map<number, number>;
  systemReservationId: number | null;
};

export type RankCheckOptions = {
  feature?: "rank_tracking" | "search_volume";
  /** A first measurement or retry, which is not one of the planned rankings. */
  requested?: boolean;
};

/**
 * The monthly caps of these owners. A banned, deleted, or deleting account has
 * a cap of zero and is returned in `blocked`, so no paid work starts for it.
 */
async function capsOf(ownerIds: string[]) {
  const caps = await quotaRepo.findMonthlySpendByUserIds(ownerIds);
  const blocked = new Set(
    await accountDeletionRepo.listBlockedSpenders(ownerIds),
  );
  for (const ownerId of blocked) {
    caps.set(ownerId, 0);
  }
  return { caps, blocked };
}

/**
 * The account side of a batch: the caps of the paying owners and the planned
 * rankings they keep free. Running sums, updated as payers are admitted.
 */
async function loadAccountBudgets(ownerIds: string[], now: Date) {
  const { caps, blocked } = await capsOf(ownerIds);
  const capped = [...caps.keys()].filter((ownerId) => !blocked.has(ownerId));
  const rows = await listPlannedRows(capped);
  const remaining = new Map<string, number>(
    capped.map((ownerId) => [
      ownerId,
      remainingPlannedUsd(
        rows.filter((row) => row.ownerId === ownerId),
        now,
      ),
    ]),
  );
  return {
    caps,
    blocked,
    remaining,
    /**
     * How posting a unit now changes what the owner still has planned: it
     * stamps the unit, which replaces the outstanding runs of all their
     * trackings of it.
     */
    postingDelta(ownerId: string, unitId: number): number {
      return rows
        .filter(
          (row) => row.ownerId === ownerId && row.serpKeywordId === unitId,
        )
        .reduce(
          (sum, row) =>
            sum +
            pendingUsd(row, now, now) -
            pendingUsd(row, row.lastEnqueuedAt, now),
          0,
        );
    },
  };
}

/**
 * Reserves one batch of scheduled tasks (class `scheduled`); rank checks by
 * default, search volume groups with `feature: "search_volume"`. One reservation per
 * paying project for that project's charge, and one without a project for the
 * provider cost of the posted tasks, so a task shared by several projects
 * counts once against the instance limits.
 *
 * Units are decided in order against running totals: a project over its limit,
 * or whose owner is over the account cap, is left out of that unit's payers;
 * the unit is posted when at least one tracker is within its limits and the
 * instance limits hold. What the account cap leaves to a charge:
 *
 * - a planned ranking (rank tracking, not `requested`): the whole cap;
 * - search volume: the cap less the planned rankings still to come;
 * - a first measurement or retry: the same, but posting it replaces the unit's
 *   planned runs of today, which are counted as such.
 */
async function reserveRankChecks(
  items: readonly RankCheckItem[],
  now: Date = new Date(),
  { feature = "rank_tracking", requested = false }: RankCheckOptions = {},
): Promise<RankCheckReservation> {
  const planned = feature === "rank_tracking" && !requested;
  const decisions = new Map<number, RankCheckDecision>();
  const settings = await loadSpendSettings();
  const involved = [
    ...new Set(items.flatMap((item) => item.charges.map((c) => c.projectId))),
  ];
  const projectLimits = await resolveProjectLimits(
    involved,
    settings.projectMonthlyDefaultUsd,
  );
  const ownerByProject = new Map(
    items.flatMap((item) =>
      item.charges.map((c) => [c.projectId, c.ownerId] as const),
    ),
  );
  const owners = [...new Set(ownerByProject.values())];
  const { caps } = await capsOf(owners);
  const empty: RankCheckReservation = {
    decisions,
    reservationIds: [],
    projectReservations: new Map(),
    systemReservationId: null,
  };

  const anyLimit =
    settings.instanceDailyUsd !== null ||
    settings.instanceMonthlyUsd !== null ||
    [...projectLimits.values()].some((limit) => limit.limitUsd !== null) ||
    caps.size > 0;
  if (!anyLimit) {
    for (const item of items) {
      decisions.set(item.unitId, {
        unitId: item.unitId,
        admitted: true,
        payers: item.charges.map((c) => c.projectId),
        refused: [],
        instanceScope: null,
      });
    }
    return empty;
  }

  return inTransaction(async () => {
    await spendReservationRepo.lockInstance();
    const accounts = await loadAccountBudgets(owners, now);
    const committed = await loadCommitted(involved, now, owners);
    const running = {
      accountMonth: new Map(committed.accountMonth),
      projectMonth: new Map(committed.projectMonth),
      instanceDay: committed.instanceDay,
      instanceMonth: committed.instanceMonth,
    };
    const projectTotals = new Map<number, number>();
    let actualTotal = 0;

    for (const item of items) {
      const decision: RankCheckDecision = {
        unitId: item.unitId,
        admitted: false,
        payers: [],
        refused: [],
        instanceScope: null,
      };
      decisions.set(item.unitId, decision);

      // A unit tracked only by blocked accounts (banned, deleted, or deleting)
      // will never be posted, so skip it before checking instance limits (which
      // would otherwise spuriously fire instance-limit refusal emails).
      if (
        item.charges.length > 0 &&
        item.charges.every((charge) => accounts.blocked.has(charge.ownerId))
      ) {
        decision.refused = item.charges.map((charge) => ({
          projectId: charge.projectId,
          scope: "account_month",
        }));
        continue;
      }

      if (
        !fits(
          running.instanceDay,
          item.actualUsd,
          settings.instanceDailyUsd,
          "scheduled",
          settings.adhocCeilingPercent,
        )
      ) {
        decision.instanceScope = "instance_day";
      } else if (
        !fits(
          running.instanceMonth,
          item.actualUsd,
          settings.instanceMonthlyUsd,
          "scheduled",
          settings.adhocCeilingPercent,
        )
      ) {
        decision.instanceScope = "instance_month";
      }
      if (decision.instanceScope !== null) {
        decision.refused = item.charges.map((charge) => ({
          projectId: charge.projectId,
          scope: decision.instanceScope!,
        }));
        continue;
      }

      // Per owner, computed once for the unit so all their charges agree.
      const deltas = new Map<string, number>();
      const deltaOf = (ownerId: string) => {
        let delta = deltas.get(ownerId);
        if (delta === undefined) {
          delta =
            requested && feature === "rank_tracking"
              ? accounts.postingDelta(ownerId, item.unitId)
              : 0;
          deltas.set(ownerId, delta);
        }
        return delta;
      };
      for (const charge of item.charges) {
        const limit = projectLimits.get(charge.projectId)?.limitUsd ?? null;
        const used = running.projectMonth.get(charge.projectId) ?? 0;
        const cap = accounts.caps.get(charge.ownerId) ?? null;
        const spent = running.accountMonth.get(charge.ownerId) ?? 0;
        const kept = planned
          ? 0
          : (accounts.remaining.get(charge.ownerId) ?? 0) +
            deltaOf(charge.ownerId);
        let scope: SpendScope | null = null;
        if (accounts.blocked.has(charge.ownerId)) {
          scope = "account_month";
        } else if (
          !fits(
            used,
            charge.chargedUsd,
            limit,
            "scheduled",
            settings.adhocCeilingPercent,
          )
        ) {
          scope = "project_month";
        } else if (
          cap !== null &&
          spent + charge.chargedUsd + kept > cap + EPSILON
        ) {
          scope = "account_month";
        }
        if (scope === null) {
          decision.payers.push(charge.projectId);
          // At once, so two projects of one owner on this unit add up. A payer
          // is always admitted: the instance limits were checked above.
          running.accountMonth.set(charge.ownerId, spent + charge.chargedUsd);
        } else {
          decision.refused.push({ projectId: charge.projectId, scope });
        }
      }
      // A rank check nobody tracks is not posted; a search volume group for an
      // untracked keyword is (the instance pays), when the instance limits hold.
      const needsPayer = feature === "rank_tracking" || item.charges.length > 0;
      if (needsPayer && decision.payers.length === 0) continue;
      decision.admitted = true;

      for (const charge of item.charges) {
        if (!decision.payers.includes(charge.projectId)) continue;
        running.projectMonth.set(
          charge.projectId,
          (running.projectMonth.get(charge.projectId) ?? 0) + charge.chargedUsd,
        );
        projectTotals.set(
          charge.projectId,
          (projectTotals.get(charge.projectId) ?? 0) + charge.chargedUsd,
        );
      }
      for (const [ownerId, delta] of deltas) {
        const paid = item.charges.some(
          (charge) =>
            charge.ownerId === ownerId &&
            decision.payers.includes(charge.projectId),
        );
        if (paid) {
          accounts.remaining.set(
            ownerId,
            (accounts.remaining.get(ownerId) ?? 0) + delta,
          );
        }
      }
      running.instanceDay += item.actualUsd;
      running.instanceMonth += item.actualUsd;
      actualTotal += item.actualUsd;
    }

    const expiresAt = new Date(now.getTime() + RESERVATION_TTL_MS);
    const reservation: RankCheckReservation = {
      decisions,
      reservationIds: [],
      projectReservations: new Map(),
      systemReservationId: null,
    };
    for (const [projectId, total] of projectTotals) {
      const id = await spendReservationRepo.insert({
        projectId,
        ownerId: ownerByProject.get(projectId) ?? null,
        userId: null,
        feature,
        class: "scheduled",
        reservedUsd: roundLedgerUsd(total),
        reservedActualUsd: 0,
        expiresAt,
      });
      reservation.projectReservations.set(projectId, id);
      reservation.reservationIds.push(id);
    }
    if (actualTotal > 0) {
      const id = await spendReservationRepo.insert({
        projectId: null,
        ownerId: null,
        userId: null,
        feature,
        class: "scheduled",
        reservedUsd: 0,
        reservedActualUsd: roundLedgerUsd(actualTotal),
        expiresAt,
      });
      reservation.systemReservationId = id;
      reservation.reservationIds.push(id);
    }
    return reservation;
  });
}

/**
 * Turns the batch's reservations into spent money. Call inside the transaction
 * that wrote the ledger entries, so spent and reserved never count the same
 * money twice. Amounts are what was actually recorded.
 */
async function settleRankChecks(
  reservation: RankCheckReservation,
  recorded: {
    chargedByProject: ReadonlyMap<number, number>;
    actualUsd: number;
  },
  now: Date = new Date(),
): Promise<void> {
  for (const [projectId, id] of reservation.projectReservations) {
    await spendReservationRepo.markSettled(
      id,
      {
        chargedUsd: roundLedgerUsd(
          recorded.chargedByProject.get(projectId) ?? 0,
        ),
        actualUsd: 0,
        ledgerEntryId: null,
      },
      now,
    );
  }
  if (reservation.systemReservationId !== null) {
    await spendReservationRepo.markSettled(
      reservation.systemReservationId,
      {
        chargedUsd: 0,
        actualUsd: roundLedgerUsd(recorded.actualUsd),
        ledgerEntryId: null,
      },
      now,
    );
  }
}

/** Gives back whatever of the batch is still open (nothing was posted, or the ledger write failed). */
async function releaseRankChecks(
  reservation: RankCheckReservation,
  now: Date = new Date(),
): Promise<void> {
  await spendReservationRepo.markReleased(reservation.reservationIds, now);
}

/** Sends the 80 % and 100 % mails after a batch has been settled. */
async function notifyRankChecks(
  reservation: RankCheckReservation,
): Promise<void> {
  const projectIds = [...reservation.projectReservations.keys()];
  for (const projectId of projectIds) await notifyThresholds(projectId);
  if (reservation.systemReservationId !== null) await notifyThresholds(null);

  // The first refusal of a scope in a period sends the 100 % mail.
  const refused = new Map<
    string,
    { scope: SpendScope; projectId: number | null }
  >();
  for (const decision of reservation.decisions.values()) {
    for (const entry of decision.refused) {
      refused.set(`${entry.scope}:${entry.projectId}`, {
        scope: entry.scope,
        projectId: entry.projectId,
      });
    }
    if (decision.instanceScope !== null && decision.refused.length === 0) {
      refused.set(`${decision.instanceScope}:null`, {
        scope: decision.instanceScope,
        projectId: null,
      });
    }
  }
  for (const { scope, projectId } of refused.values()) {
    try {
      await notifyRefusal(scope, scope === "project_month" ? projectId : null);
    } catch (error) {
      log.warn({ err: error }, "spend refusal notification failed");
    }
  }
}

/**
 * What the requester may read in the refusal: the project's own figures while
 * `spend.ownersSeeAmounts` is on, otherwise which limit held and nothing else;
 * never an instance figure. A request without a user (system work) has no
 * reader, so it gets the least.
 */
async function refusalFor(error: unknown): Promise<unknown> {
  if (!(error instanceof SpendLimitReachedError)) return error;
  try {
    const settings = await loadSpendSettings();
    return error.withVisibility(settings.ownersSeeAmounts ? "project" : "none");
  } catch (lookupError) {
    log.warn({ err: lookupError }, "could not look up who reads a refusal");
    return error;
  }
}

/** The first refusal of a scope in a period sends the 100 % mail; never fails the caller. */
async function mailRefusal(
  error: unknown,
  projectId: number | null,
): Promise<void> {
  if (!(error instanceof SpendLimitReachedError)) return;
  try {
    await notifyRefusal(error.scope, projectId);
  } catch (mailError) {
    log.warn({ err: mailError }, "spend refusal notification failed");
  }
}

/**
 * Quiet refusal for a banned, deleted, or deleting owner: the same
 * `account_month` refusal as a used-up account cap (never sends mail).
 */
async function blockedOwnerError(
  ctx: SpendContext,
  maxUsd: number,
  klass: SpendClass,
): Promise<SpendLimitReachedError | null> {
  if (ctx.projectId === null || ctx.ownerId === null) return null;
  const blocked = await accountDeletionRepo.listBlockedSpenders([ctx.ownerId]);
  if (blocked.length === 0) return null;
  return new SpendLimitReachedError("account_month", 0, 0, maxUsd, klass);
}

async function reserveWithinLimits(
  ctx: SpendContext,
  estimate: CostEstimate,
  options: { class: SpendClass },
): Promise<SpendReservation> {
  const now = new Date();
  const blocked = await blockedOwnerError(ctx, estimate.maxUsd, options.class);
  if (blocked) throw blocked;
  const settings = await loadSpendSettings();
  const project = await projectLimitOf(
    ctx.projectId,
    settings.projectMonthlyDefaultUsd,
    settings.invalidLimits.has("project_month"),
  );
  const none =
    project.limitUsd === null &&
    settings.instanceDailyUsd === null &&
    settings.instanceMonthlyUsd === null &&
    settings.invalidLimits.size === 0 &&
    (ctx.projectId === null ||
      ctx.ownerId === null ||
      (await accountCapOf(ctx.ownerId)) === null);
  if (none) return { id: null, projectId: ctx.projectId };

  return inTransaction(async () => {
    await spendReservationRepo.lockInstance();
    const outcome = await evaluate(ctx, estimate.maxUsd, options.class, now);
    if (outcome.error) throw outcome.error;
    const id = await spendReservationRepo.insert({
      projectId: ctx.projectId,
      ownerId: ctx.projectId === null ? null : ctx.ownerId,
      userId: ctx.userId,
      feature: ctx.feature,
      class: options.class,
      ...reservedAmounts(ctx, roundLedgerUsd(estimate.maxUsd)),
      expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS),
    });
    return { id, projectId: ctx.projectId };
  });
}

export const spendGuard: SpendGuard & {
  check(
    ctx: SpendContext,
    estimate: Pick<CostEstimate, "maxUsd">,
    klass: SpendClass,
    options?: { notify?: boolean },
  ): Promise<void>;
  reserveRankChecks: typeof reserveRankChecks;
  settleRankChecks: typeof settleRankChecks;
  releaseRankChecks: typeof releaseRankChecks;
  notifyRankChecks: typeof notifyRankChecks;
} = {
  async reserve(ctx, estimate, options) {
    try {
      return await reserveWithinLimits(ctx, estimate, options);
    } catch (error) {
      await mailRefusal(error, ctx.projectId);
      throw await refusalFor(error);
    }
  },

  async settle(
    reservation: SpendReservation,
    settlement: SpendSettlement,
    ledgerEntryId,
  ) {
    if (reservation.id === null) return;
    await spendReservationRepo.markSettled(
      reservation.id,
      {
        chargedUsd: settlement.chargedUsd,
        actualUsd: settlement.actualUsd,
        ledgerEntryId,
      },
      new Date(),
    );
  },

  async release(reservation) {
    if (reservation.id === null) return;
    await spendReservationRepo.markReleased([reservation.id], new Date());
  },

  async afterCommit(reservation) {
    if (reservation.id === null) return;
    try {
      await notifyThresholds(reservation.projectId ?? null);
    } catch (error) {
      log.warn({ err: error }, "spend notification failed");
    }
  },

  /**
   * The up-front check: the limits, without holding anything. Throws
   * `spend_limit_reached`. `notify: false` for a preview: no mail, no key.
   */
  async check(ctx, estimate, klass, options = {}) {
    const blocked = await blockedOwnerError(ctx, estimate.maxUsd, klass);
    if (blocked) {
      if (options.notify !== false) {
        await mailRefusal(blocked, ctx.projectId);
      }
      throw await refusalFor(blocked);
    }
    const outcome = await evaluate(ctx, estimate.maxUsd, klass, new Date());
    if (outcome.error) {
      if (options.notify !== false) {
        await mailRefusal(outcome.error, ctx.projectId);
      }
      throw await refusalFor(outcome.error);
    }
  },

  reserveRankChecks,
  settleRankChecks,
  releaseRankChecks,
  notifyRankChecks,
};

registerDefaultSpendGuard(spendGuard);
