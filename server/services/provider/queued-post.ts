import { componentLogger } from "#server/infra/logger";
import { inTransaction } from "#server/repositories/transaction.repo";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  roundLedgerUsd,
  type CostEstimate,
} from "~~/shared/utils/cost-estimate";
import { PROVIDER_FEATURES } from "~~/shared/utils/provider-features";

import { assertProviderConfigured } from "./configured";
import { CostAboveMaxError, ProviderError } from "./errors";
import { writeLedgerEntry } from "./ledger";
// Registers the Postgres spend guard as the default guard of the port.
import "#server/services/spend/guard";
import { getSpendGuard } from "./spend-guard";

import type { ProviderCallContext } from "./types";

const log = componentLogger("queuedPost");

/** What the provider answered for one posted task slot, in request order. */
export type PostedTaskSlot = {
  /** Null where the provider accepted the batch but returned no id for this slot. */
  providerTaskId: string | null;
  /** The `cost` of the task_post answer; null when the provider left it out. */
  costUsd: number | null;
};

export type QueuedPostResult = {
  slots: PostedTaskSlot[];
  /** What the provider billed for the batch (the ledger's actual cost). */
  actualUsd: number;
  /** What the project was charged. */
  chargedUsd: number;
  /** The spend reservation that held the money; null when no limit applied. */
  reservationId: number | null;
};

export type QueuedPostOptions = {
  /** The price of the whole batch: what is reserved and checked against `maxCostUsd`. */
  estimate: CostEstimate;
  /** The caller's ceiling; a batch whose worst case is above it is refused before anything is sent. */
  maxCostUsd?: number;
  /** The provider endpoint, as written to the ledger. */
  endpoint: string;
  /**
   * The price of one task from the price table. Used as the charge of a task
   * whose `task_post` answer carried no cost, so the project is still charged.
   */
  fallbackTaskUsd: number;
  /**
   * Creates the caller's own rows once the money is held. Throw to stop: the
   * reservation is released and nothing is sent.
   */
  prepare?: () => Promise<void>;
  /** Sends the tasks (one `task_post`). */
  post: () => Promise<PostedTaskSlot[]>;
  /**
   * Runs inside the transaction that writes the ledger entries and settles the
   * reservation, so a task is never in the ledger without the caller's row
   * for it. Not called when no slot came back with an id.
   */
  record: (result: QueuedPostResult) => Promise<void>;
  /** Undoes `prepare` when nothing was posted (the post failed, or no slot had an id). */
  rollback?: () => Promise<void>;
};

/**
 * The paid path for queued tasks that are not rank tracking (ADR-010): the
 * counterpart of `callProvider` for a request whose answer arrives later.
 * Nothing else may post a paid task for a user-started feature.
 *
 * Order: configured check, ownership, the caller's `maxCostUsd`, spend guard
 * `reserve`, the caller's `prepare`, the post, then one transaction that writes
 * one ledger entry per posted task (actual cost from the `task_post` answer,
 * charged in full to the paying project), runs the caller's `record` and
 * settles the reservation. A failure before a billed answer releases the
 * reservation. The money is spent when the task is posted, so the reservation
 * settles then, not when the answer arrives.
 */
export async function postQueuedTasks(
  ctx: ProviderCallContext,
  options: QueuedPostOptions,
): Promise<QueuedPostResult> {
  assertProviderConfigured();
  if (!isSystemContext(ctx.actor) && ctx.projectCuid === null) {
    throw new ServiceError(400, "A project is required for this request");
  }
  const project =
    ctx.projectCuid === null
      ? null
      : await requireOwnedProject(ctx.actor, ctx.projectCuid);
  const userId = isSystemContext(ctx.actor) ? null : ctx.actor;
  const actorReason = isSystemContext(ctx.actor) ? ctx.actor.reason : null;

  const { estimate } = options;
  if (
    options.maxCostUsd !== undefined &&
    estimate.maxUsd > options.maxCostUsd + 1e-9
  ) {
    throw new CostAboveMaxError(estimate.maxUsd, options.maxCostUsd);
  }

  const guard = getSpendGuard();
  const reservation = await guard.reserve(
    {
      projectId: project?.id ?? null,
      userId,
      actorReason,
      feature: ctx.feature,
    },
    estimate,
    {
      maxCostUsd: options.maxCostUsd,
      class: PROVIDER_FEATURES[ctx.feature].scheduled ? "scheduled" : "adhoc",
    },
  );

  try {
    await options.prepare?.();
  } catch (error) {
    await guard.release(reservation);
    throw error;
  }

  let slots: PostedTaskSlot[];
  try {
    slots = await options.post();
  } catch (error) {
    await guard.release(reservation);
    await options.rollback?.();
    throw error;
  }

  const posted = slots.filter(
    (slot): slot is PostedTaskSlot & { providerTaskId: string } =>
      slot.providerTaskId !== null,
  );
  if (posted.length === 0) {
    await guard.release(reservation);
    await options.rollback?.();
    throw new ProviderError(
      "provider_failed",
      "The provider accepted the request but returned no task id",
    );
  }

  let actualUsd = 0;
  let chargedUsd = 0;
  try {
    await inTransaction(async () => {
      let lastEntryId = 0;
      actualUsd = 0;
      chargedUsd = 0;
      for (const slot of posted) {
        if (slot.costUsd === null) {
          log.warn(
            { endpoint: options.endpoint, providerTaskId: slot.providerTaskId },
            "task_post answer carries no cost; charging the price table",
          );
        }
        const actual = slot.costUsd ?? 0;
        const charge = roundLedgerUsd(slot.costUsd ?? options.fallbackTaskUsd);
        const written = await writeLedgerEntry({
          provider: "dataforseo",
          feature: ctx.feature,
          endpoint: options.endpoint,
          units: 1,
          costUsd: actual,
          cached: false,
          externalTaskId: slot.providerTaskId,
          userId,
          actorReason,
          charges: project
            ? [{ projectId: project.id, chargedUsd: charge }]
            : [],
        });
        if (!written.recorded) continue;
        lastEntryId = written.entryId;
        actualUsd += actual;
        chargedUsd += written.chargedUsd;
      }
      await options.record({
        slots,
        actualUsd: roundLedgerUsd(actualUsd),
        chargedUsd: roundLedgerUsd(chargedUsd),
        reservationId: reservation.id,
      });
      if (lastEntryId === 0) {
        // Every task id was already in the ledger: nothing new was spent.
        await guard.release(reservation);
        return;
      }
      await guard.settle(
        reservation,
        {
          chargedUsd: roundLedgerUsd(chargedUsd),
          actualUsd: roundLedgerUsd(actualUsd),
        },
        lastEntryId,
      );
    });
  } catch (error) {
    // The tasks are posted and billed but not recorded: say so loudly. The
    // reservation expires by itself; releasing it needs the same database.
    log.error(
      {
        err: error,
        feature: ctx.feature,
        tasks: posted.map((slot) => slot.providerTaskId),
      },
      "paid queued tasks could not be recorded",
    );
    throw error;
  }

  try {
    await guard.afterCommit?.(reservation);
  } catch (error) {
    log.warn({ err: error }, "spend guard afterCommit failed");
  }

  return {
    slots,
    actualUsd: roundLedgerUsd(actualUsd),
    chargedUsd: roundLedgerUsd(chargedUsd),
    reservationId: reservation.id,
  };
}
