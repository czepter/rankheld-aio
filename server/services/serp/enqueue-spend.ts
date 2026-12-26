import { componentLogger } from "#server/infra/logger";
import * as serpDayWithheldRepo from "#server/repositories/serp-day-withheld.repo";
import * as spendSkipRepo from "#server/repositories/spend-skip.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  spendGuard,
  type RankCheckReservation,
} from "#server/services/spend/guard";
import { instanceSerpDepth, serpDepthsOfAccounts } from "./depth";
import { spendPeriods } from "#server/services/spend/limits";
import type { SpendScope } from "#server/services/spend/errors";
import {
  hasSerpOperator,
  serpTaskUsd,
} from "~~/shared/utils/serp-cost-estimate";

import type { TaskPayer } from "#server/services/provider/task-ledger";
import type { SerpFetchInput } from "#server/workers/lib/serp/provider";

const log = componentLogger("serpEnqueueSpend");

/**
 * The spend side of `enqueueSerpTasks` (RANKH-43): before a batch of rank
 * checks is posted, every tracker of every unit is held against its project
 * limit and the provider cost against the instance limits.
 *
 * - A project over its limit is left out of the payers of a unit; the unit is
 *   still posted when another tracker is within its limit, and the project's
 *   view of that day is withheld (`serp_day_withheld`).
 * - A unit nobody can pay for is not posted and not stamped, so it is due again
 *   on the first run that fits; the reason is stored in `spend_skips`.
 * - Every project within its limit is charged the full price of the task at its
 *   owner's depth (RANKH-106); nothing depends on the other trackers.
 * - The task is posted with the largest depth among the projects that pay for it.
 */

/** A project that pays for a task, with the depth of its owner. */
export type RankCheckPayer = TaskPayer & { depth: number };

export type RankCheckBatchPlan = {
  /** Inputs the provider may be asked for, at the depth to post them with. */
  postable: SerpFetchInput[];
  /** unit id → projects that pay for its task. Undefined: everybody (no guard). */
  payingProjects: ReadonlyMap<number, readonly RankCheckPayer[]> | undefined;
  /**
   * Writes the days the projects that are not paying for a unit may not see
   * (`serp_day_withheld`). Call it before posting.
   */
  withhold(postedOn: Date): Promise<void>;
  /**
   * The projects that paid for these units' tasks now see the day: removes a
   * withheld row an earlier check of the same day left behind. Call it once the
   * ledger holds the charges.
   */
  charged(unitIds: readonly number[], postedOn: Date): Promise<void>;
  /** The provider took at least one task: the money is spent, `finish` must not give it back unsettled. */
  markPosted(): void;
  /** Settles the reservations from what the ledger recorded. Passed to `recordPostedSerpTasks`. */
  settle(recorded: {
    chargedByProject: ReadonlyMap<number, number>;
    actualUsd: number;
  }): Promise<void>;
  /**
   * Gives back whatever is still held, and sends the 80 % / 100 % mails. Always
   * call it. After `markPosted` without a successful `settle` nothing is given
   * back: the reservations expire on their own, so spent money is never freed.
   */
  finish(): Promise<void>;
};

/** Collects the skips of one run, so a project's row counts once per run. */
export type SkipCollector = {
  /** Units the limits kept out of the batch entirely. */
  readonly unitsSkipped: number;
  /**
   * The ids of those units, where the caller passed them to `countUnit`. The
   * same-day catch-up reads them: a unit held at a limit is no failed run.
   */
  readonly skippedUnitIds: readonly number[];
  /** `projectId` null: nobody tracks the unit, only an instance limit held it back. */
  add(projectId: number | null, scope: SpendScope, unitId: number): void;
  countUnit(unitId?: number): void;
  flush(now: Date): Promise<void>;
};

export function createSkipCollector(
  feature: "rank_tracking" | "search_volume" = "rank_tracking",
): SkipCollector {
  const byKey = new Map<
    string,
    { projectId: number | null; scope: SpendScope; units: Set<number> }
  >();
  let unitsSkipped = 0;
  const skippedUnitIds = new Set<number>();
  return {
    get unitsSkipped() {
      return unitsSkipped;
    },
    get skippedUnitIds() {
      return [...skippedUnitIds];
    },
    add(projectId, scope, unitId) {
      const key = `${projectId}:${scope}`;
      let entry = byKey.get(key);
      if (!entry) {
        entry = { projectId, scope, units: new Set() };
        byKey.set(key, entry);
      }
      entry.units.add(unitId);
    },
    countUnit(unitId) {
      unitsSkipped += 1;
      if (unitId !== undefined) skippedUnitIds.add(unitId);
    },
    async flush(now) {
      if (byKey.size === 0) return;
      const { day, monthStart } = spendPeriods(now);
      await spendSkipRepo.recordSkips(
        [...byKey.values()].map((entry) => ({
          projectId: entry.projectId,
          feature,
          scope: entry.scope,
          // A daily limit is hit again tomorrow or not at all, so it is kept
          // under its day; a monthly one under its month.
          periodStart: entry.scope === "instance_day" ? day : monthStart,
          units: entry.units.size,
        })),
        now,
      );
    },
  };
}

function unitIdOf(input: SerpFetchInput): number {
  return Number(input.tag.split(":")[1]);
}

/** The largest depth any of them needs; the instance depth without any. */
function deepestOf(payers: readonly RankCheckPayer[]): number {
  return payers.length === 0
    ? instanceSerpDepth()
    : Math.max(...payers.map((payer) => payer.depth));
}

/**
 * Reserves one batch (class `scheduled`) and says what may be posted.
 * `requested` marks a first measurement or retry: the account cap then keeps
 * the planned rankings free.
 */
export async function planRankCheckBatch(
  batch: readonly SerpFetchInput[],
  skips: SkipCollector,
  { requested = false }: { requested?: boolean } = {},
): Promise<RankCheckBatchPlan> {
  const unitIds = batch.map(unitIdOf).filter(Number.isFinite);
  const trackers =
    await trackedKeywordRepo.listActiveTrackersBySerpKeywordIds(unitIds);
  // Read on every batch: a changed account value applies from this post on.
  const depths = await serpDepthsOfAccounts(
    trackers.map((tracker) => tracker.ownerId),
  );
  const trackersByUnit = new Map<number, RankCheckPayer[]>();
  for (const tracker of trackers) {
    const list = trackersByUnit.get(tracker.serpKeywordId) ?? [];
    list.push({
      projectId: tracker.projectId,
      ownerId: tracker.ownerId,
      depth: depths.get(tracker.ownerId)!,
    });
    trackersByUnit.set(tracker.serpKeywordId, list);
  }

  const items = batch.map((input) => {
    const unitId = unitIdOf(input);
    const unitTrackers = trackersByUnit.get(unitId) ?? [];
    const hasOperator = hasSerpOperator(input.keyword);
    return {
      unitId,
      // Who is admitted is not known yet, so the instance limits hold the
      // price of the deepest task this unit could be posted with.
      actualUsd: serpTaskUsd({ depth: deepestOf(unitTrackers), hasOperator }),
      charges: unitTrackers.map(({ projectId, ownerId, depth }) => ({
        projectId,
        ownerId,
        chargedUsd: serpTaskUsd({ depth, hasOperator }),
      })),
    };
  });

  const reservation: RankCheckReservation = await spendGuard.reserveRankChecks(
    items,
    new Date(),
    { requested },
  );

  const postable: SerpFetchInput[] = [];
  const payingProjects = new Map<number, RankCheckPayer[]>();
  const refusedByUnit = new Map<number, number[]>();
  for (const input of batch) {
    const unitId = unitIdOf(input);
    const decision = reservation.decisions.get(unitId);
    if (!decision || !decision.admitted) {
      // Nobody can pay: not posted, and the reason is kept for every tracker.
      if (decision && decision.refused.length > 0) {
        skips.countUnit(unitId);
        for (const refused of decision.refused) {
          skips.add(refused.projectId, refused.scope, unitId);
        }
      }
      continue;
    }
    const payers = (trackersByUnit.get(unitId) ?? []).filter((payer) =>
      decision.payers.includes(payer.projectId),
    );
    postable.push({ ...input, depth: deepestOf(payers) });
    payingProjects.set(unitId, payers);
    if (decision.refused.length > 0) {
      refusedByUnit.set(
        unitId,
        decision.refused.map((refused) => refused.projectId),
      );
      for (const refused of decision.refused) {
        skips.add(refused.projectId, refused.scope, unitId);
      }
    }
  }

  const lifecycle = reservationLifecycle(reservation);
  return {
    postable,
    payingProjects,
    async withhold(postedOn) {
      const day = postedOn.toISOString().slice(0, 10);
      const rows = postable.flatMap((input) => {
        const unitId = unitIdOf(input);
        return (refusedByUnit.get(unitId) ?? []).map((projectId) => ({
          projectId,
          serpKeywordId: unitId,
          date: day,
        }));
      });
      // A project that was not charged for the task does not see its result
      // (unless it was charged for this unit earlier the same day).
      await serpDayWithheldRepo.insertUnlessCharged(rows);
    },
    async charged(unitIds, postedOn) {
      const day = postedOn.toISOString().slice(0, 10);
      await serpDayWithheldRepo.deleteDays(
        unitIds.flatMap((unitId) =>
          (payingProjects.get(unitId) ?? []).map(({ projectId }) => ({
            projectId,
            serpKeywordId: unitId,
            date: day,
          })),
        ),
      );
    },
    ...lifecycle,
  };
}

/**
 * What happens to a batch's reservations once the provider has been asked.
 * Shared by every batch of scheduled paid tasks (rank checks, search volume).
 */
export function reservationLifecycle(reservation: RankCheckReservation): {
  markPosted(): void;
  settle(recorded: {
    chargedByProject: ReadonlyMap<number, number>;
    actualUsd: number;
  }): Promise<void>;
  finish(): Promise<void>;
} {
  let posted = false;
  let settled = false;
  return {
    markPosted() {
      posted = true;
    },
    async settle(recorded) {
      await spendGuard.settleRankChecks(reservation, recorded);
      settled = true;
    },
    async finish() {
      try {
        // After a post without a successful settle nothing is given back: the
        // reservations expire on their own, so spent money is never freed.
        if (!posted || settled) {
          await spendGuard.releaseRankChecks(reservation);
        }
        await spendGuard.notifyRankChecks(reservation);
      } catch (error) {
        log.warn({ err: error }, "reservation cleanup failed");
      }
    },
  };
}
