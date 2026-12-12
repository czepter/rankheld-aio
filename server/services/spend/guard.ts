import { componentLogger } from "#server/infra/logger";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import * as userRepo from "#server/repositories/user.repo";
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
  fits,
  firstExceeded,
  loadCommitted,
  loadSpendSettings,
  resolveProjectLimits,
} from "./limits";
import { notifyRefusal, notifyThresholds } from "./notify";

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
    !(klass === "adhoc" && invalidScopes.size > 0)
  ) {
    return { applies: false, error: null };
  }
  const committed = await loadCommitted(
    ctx.projectId === null ? [] : [ctx.projectId],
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
    ),
  };
}

/** One unit of a rank-check batch: its provider cost and what each tracker would be charged. */
export type RankCheckItem = {
  unitId: number;
  /** Worst-case provider cost of the task; counts once against the instance limits. */
  actualUsd: number;
  /** Every active tracker with its own charge. */
  charges: { projectId: number; chargedUsd: number }[];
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

/**
 * Reserves one batch of scheduled tasks (class `scheduled`); rank checks by
 * default, search volume groups with `feature: "search_volume"`. One reservation per
 * paying project for that project's charge, and one without a project for the
 * provider cost of the posted tasks, so a task shared by several projects
 * counts once against the instance limits.
 *
 * Units are decided in order against running totals: a project over its limit
 * is left out of that unit's payers; the unit is posted when at least one
 * tracker is within its limit and the instance limits hold.
 */
async function reserveRankChecks(
  items: readonly RankCheckItem[],
  now: Date = new Date(),
  feature: "rank_tracking" | "search_volume" = "rank_tracking",
): Promise<RankCheckReservation> {
  const decisions = new Map<number, RankCheckDecision>();
  const settings = await loadSpendSettings();
  const involved = [
    ...new Set(items.flatMap((item) => item.charges.map((c) => c.projectId))),
  ];
  const projectLimits = await resolveProjectLimits(
    involved,
    settings.projectMonthlyDefaultUsd,
  );
  const empty: RankCheckReservation = {
    decisions,
    reservationIds: [],
    projectReservations: new Map(),
    systemReservationId: null,
  };

  const anyLimit =
    settings.instanceDailyUsd !== null ||
    settings.instanceMonthlyUsd !== null ||
    [...projectLimits.values()].some((limit) => limit.limitUsd !== null);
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
    const committed = await loadCommitted(involved, now);
    const running = {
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

      for (const charge of item.charges) {
        const limit = projectLimits.get(charge.projectId)?.limitUsd ?? null;
        const used = running.projectMonth.get(charge.projectId) ?? 0;
        if (
          fits(
            used,
            charge.chargedUsd,
            limit,
            "scheduled",
            settings.adhocCeilingPercent,
          )
        ) {
          decision.payers.push(charge.projectId);
        } else {
          decision.refused.push({
            projectId: charge.projectId,
            scope: "project_month",
          });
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
 * What the requester may read in the refusal. An admin reads every figure; an
 * owner reads the project's own figures only while `spend.ownersSeeAmounts` is
 * on, and never an instance figure. A request without a user (system work) has
 * no reader, so it gets the least.
 */
async function refusalFor(
  error: unknown,
  userId: string | null,
): Promise<unknown> {
  if (!(error instanceof SpendLimitReachedError)) return error;
  try {
    if (
      userId !== null &&
      (await userRepo.findById(userId))?.role === "admin"
    ) {
      return error.withVisibility("all");
    }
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

async function reserveWithinLimits(
  ctx: SpendContext,
  estimate: CostEstimate,
  options: { class: SpendClass },
): Promise<SpendReservation> {
  const now = new Date();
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
    settings.invalidLimits.size === 0;
  if (none) return { id: null, projectId: ctx.projectId };

  return inTransaction(async () => {
    await spendReservationRepo.lockInstance();
    const outcome = await evaluate(ctx, estimate.maxUsd, options.class, now);
    if (outcome.error) throw outcome.error;
    const id = await spendReservationRepo.insert({
      projectId: ctx.projectId,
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
      throw await refusalFor(error, ctx.userId);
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

  /** The up-front check: the limits, without holding anything. Throws `spend_limit_reached`. */
  async check(ctx, estimate, klass) {
    const outcome = await evaluate(ctx, estimate.maxUsd, klass, new Date());
    if (outcome.error) {
      await mailRefusal(outcome.error, ctx.projectId);
      throw await refusalFor(outcome.error, ctx.userId);
    }
  },

  reserveRankChecks,
  settleRankChecks,
  releaseRankChecks,
  notifyRankChecks,
};

registerDefaultSpendGuard(spendGuard);
