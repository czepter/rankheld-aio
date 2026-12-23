import { componentLogger } from "#server/infra/logger";
import { inTransaction } from "#server/repositories/transaction.repo";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  roundLedgerUsd,
  type CostEstimate,
} from "~~/shared/utils/cost-estimate";
import { PROVIDER_FEATURES } from "~~/shared/utils/provider-features";

import { assertProviderConfigured } from "./configured";
import {
  classifyDataForSeoStatus,
  CostAboveMaxError,
  ProviderError,
} from "./errors";
// Registers the Postgres spend guard as the default guard of the port.
import "#server/services/spend/guard";
import { getSpendGuard } from "./spend-guard";
import {
  recordUnconfirmedSpend,
  writeTaskResiliently,
  type RecordedTask,
} from "./task-recording";

import type { ProviderCallContext } from "./types";

const log = componentLogger("queuedPost");

/** What the provider answered for one posted task slot, in request order. */
export type PostedTaskSlot = {
  /** Null where the provider returned no id for this slot, or refused it. */
  providerTaskId: string | null;
  /** The `cost` of the task_post answer; null when the provider left it out. */
  costUsd: number | null;
  /**
   * The task's own status code when the provider refused this task inside an
   * otherwise fine answer. A refused task is not charged.
   */
  rejectedStatusCode?: number;
};

export type QueuedPostResult = {
  slots: PostedTaskSlot[];
  /**
   * The request was sent but no answer came back (a timeout, a connection lost
   * after sending). The slots carry no task ids; the money counted is the
   * estimate. The caller keeps its rows pending: a late result is matched by
   * the tag it sent.
   */
  unconfirmed: boolean;
  /** What reached the ledger as the provider's cost (the estimate when unconfirmed). */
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
   * Creates the caller's own rows once the money is held. Create them with
   * everything the tag needs to find them again, before anything is sent.
   * Throw to stop: the reservation is released and nothing is sent.
   */
  prepare?: () => Promise<void>;
  /** Sends the tasks (one `task_post`). */
  post: () => Promise<PostedTaskSlot[]>;
  /**
   * Stores what the post produced on the caller's rows, after the ledger was
   * written. May fail (the project may be gone): the money is booked either
   * way, and the failure is logged, not thrown.
   */
  record: (result: QueuedPostResult) => Promise<void>;
  /** Undoes `prepare` when nothing was posted and nothing can have been billed. */
  rollback?: () => Promise<void>;
};

/**
 * The paid path for queued tasks that are not rank tracking (ADR-010): the
 * counterpart of `callProvider` for a request whose answer arrives later.
 * Nothing else may post a paid task for a user-started feature.
 *
 * Order: configured check, ownership, the caller's `maxCostUsd`, spend guard
 * `reserve`, the caller's `prepare`, the post, the ledger, the caller's
 * `record`.
 *
 * - A failure that cannot have been billed releases the reservation and rolls
 *   the caller's rows back.
 * - A failure that may have been billed (a timeout, a connection lost after
 *   sending) books the expected cost (`recordUnconfirmedSpend`), settles the
 *   reservation with it, and rethrows. Nothing is posted again; the caller's
 *   rows stay.
 * - A task the provider refused is not charged; when every task was refused
 *   the reservation is released.
 * - Every accepted task is written to the ledger on its own
 *   (`writeTaskResiliently`): a project deleted in the meantime still gets its
 *   instance-level cost booked. When a write fails altogether the reservation
 *   is kept (it expires on its own), never released: releasing it would make
 *   money that was spent look free.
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
      : await requireProjectAccess(ctx.actor, ctx.projectCuid, "project.spend");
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
      ownerId: project?.userId ?? null,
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

  const settle = (recorded: {
    chargedUsd: number;
    actualUsd: number;
    entryId: number;
  }) =>
    guard.settle(
      reservation,
      {
        chargedUsd: roundLedgerUsd(recorded.chargedUsd),
        actualUsd: roundLedgerUsd(recorded.actualUsd),
      },
      recorded.entryId,
    );

  const finish = async (result: QueuedPostResult): Promise<void> => {
    try {
      await options.record(result);
    } catch (error) {
      // The money is booked; the caller's rows may be gone (a deleted project).
      log.error(
        { err: error, feature: ctx.feature },
        "the caller could not store the result of a paid post",
      );
    }
    try {
      await guard.afterCommit?.(reservation);
    } catch (error) {
      log.warn({ err: error }, "spend guard afterCommit failed");
    }
  };

  let slots: PostedTaskSlot[];
  try {
    slots = await options.post();
  } catch (error) {
    if (error instanceof ProviderError && error.possiblyBilled) {
      // No answer, but the provider may have taken the tasks and billed them.
      // The expected cost stays counted. Nothing is posted again.
      // The caller reads the amount where every billed failure carries it.
      error.billedUsd = roundLedgerUsd(estimate.expectedUsd);
      let recorded: RecordedTask | null = null;
      const { complete } = await recordUnconfirmedSpend(
        {
          provider: "dataforseo",
          feature: ctx.feature,
          endpoint: options.endpoint,
          units: estimate.units,
          estimatedUsd: roundLedgerUsd(estimate.expectedUsd),
          userId,
          actorReason,
          charges: project
            ? [
                {
                  projectId: project.id,
                  ownerId: project.userId,
                  chargedUsd: roundLedgerUsd(estimate.expectedUsd),
                },
              ]
            : [],
        },
        async (written) => {
          recorded = written;
          await settle(written);
        },
      );
      if (!complete) {
        log.error(
          { endpoint: options.endpoint, feature: ctx.feature },
          "possibly billed queued post could not be recorded; reservation kept",
        );
      }
      const booked = recorded as RecordedTask | null;
      await finish({
        slots: [],
        unconfirmed: true,
        actualUsd: booked?.actualUsd ?? 0,
        chargedUsd: booked?.chargedUsd ?? 0,
        reservationId: reservation.id,
      });
      throw error;
    }
    await guard.release(reservation);
    await options.rollback?.();
    throw error;
  }

  const accepted = slots.filter(
    (slot): slot is PostedTaskSlot & { providerTaskId: string } =>
      slot.providerTaskId !== null && slot.rejectedStatusCode === undefined,
  );
  if (accepted.length === 0) {
    // Nothing was accepted, so nothing was billed.
    await guard.release(reservation);
    await finish({
      slots,
      unconfirmed: false,
      actualUsd: 0,
      chargedUsd: 0,
      reservationId: reservation.id,
    });
    const refused = slots.find((slot) => slot.rejectedStatusCode !== undefined);
    if (refused) {
      throw new ProviderError(
        classifyDataForSeoStatus(refused.rejectedStatusCode ?? null),
        `The provider refused the request (${refused.rejectedStatusCode})`,
        refused.rejectedStatusCode ?? null,
        false,
      );
    }
    await options.rollback?.();
    throw new ProviderError(
      "provider_failed",
      "The provider accepted the request but returned no task id",
    );
  }

  // Every accepted task on its own, so one that cannot be written does not take
  // the others with it.
  let actualUsd = 0;
  let chargedUsd = 0;
  let lastEntryId = 0;
  let complete = true;
  for (const slot of accepted) {
    if (slot.costUsd === null) {
      log.warn(
        { endpoint: options.endpoint, providerTaskId: slot.providerTaskId },
        "task_post answer carries no cost; charging the price table",
      );
    }
    const result = await writeTaskResiliently({
      provider: "dataforseo",
      feature: ctx.feature,
      endpoint: options.endpoint,
      units: 1,
      costUsd: slot.costUsd ?? 0,
      externalTaskId: slot.providerTaskId,
      userId,
      actorReason,
      charges: project
        ? [
            {
              projectId: project.id,
              ownerId: project.userId,
              chargedUsd: roundLedgerUsd(
                slot.costUsd ?? options.fallbackTaskUsd,
              ),
            },
          ]
        : [],
    });
    if (result.status === "recorded") {
      lastEntryId = result.entryId;
      actualUsd += result.actualUsd;
      chargedUsd += result.chargedUsd;
    } else if (result.status === "failed") {
      complete = false;
    }
  }

  if (!complete) {
    // Billed but not fully recorded: keep the reservation until it expires.
    log.error(
      {
        feature: ctx.feature,
        tasks: accepted.map((slot) => slot.providerTaskId),
      },
      "paid queued tasks are not fully in the cost ledger; reservation kept",
    );
  } else if (lastEntryId === 0) {
    // Every task id was in the ledger already: nothing new was spent.
    await guard.release(reservation);
  } else {
    try {
      await inTransaction(() =>
        settle({ chargedUsd, actualUsd, entryId: lastEntryId }),
      );
    } catch (error) {
      log.error(
        { err: error, feature: ctx.feature },
        "recorded queued tasks could not settle the reservation; kept",
      );
    }
  }

  const result: QueuedPostResult = {
    slots,
    unconfirmed: false,
    actualUsd: roundLedgerUsd(actualUsd),
    chargedUsd: roundLedgerUsd(chargedUsd),
    reservationId: reservation.id,
  };
  await finish(result);
  return result;
}
