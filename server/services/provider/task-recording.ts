import { componentLogger } from "#server/infra/logger";
import * as projectRepo from "#server/repositories/project.repo";
import { inTransaction } from "#server/repositories/transaction.repo";

import {
  UNCONFIRMED_ENDPOINT_SUFFIX,
  writeLedgerEntry,
  type LedgerCharge,
} from "./ledger";

import type { ProviderName } from "~~/shared/utils/provider-features";

const log = componentLogger("taskRecording");

/**
 * Writing one billed (or possibly billed) provider task to the ledger without
 * losing it. Shared by every feature that posts paid work: rank tracking,
 * search volume, and whatever comes next. The feature is a free key; nothing
 * here knows what it stands for.
 *
 * A task that was sent is spent, whatever happens to the rest of the system
 * afterwards. So the write is tried three times, each one weaker than the last
 * but never silent:
 *
 *   1. as planned, charges included;
 *   2. without the projects that no longer exist (a project deleted while the
 *      task was in flight breaks the charge's foreign key);
 *   3. without any charge, so the instance-level provider cost is still booked.
 *
 * A charge that is dropped on the way still counts against its owner's account
 * (`formerCharges`).
 *
 * Only when all three fail does the caller get `failed`. It must then KEEP its
 * spend reservation (let it expire) instead of releasing it, because releasing
 * would turn money that was spent into money that is free.
 */

export type TaskLedgerEntry = {
  provider: ProviderName;
  /** Any feature key; written to the ledger and its rollups as is. */
  feature: string;
  endpoint: string;
  units: number;
  /** What the provider reported (or the expected cost, for an unconfirmed task). */
  costUsd: number;
  /** The provider's task id; makes a second write of the same task a no-op. */
  externalTaskId: string | null;
  userId: string | null;
  actorReason: string | null;
  /** Projects charged, with the amount each one is charged. */
  charges: readonly LedgerCharge[];
};

/** What actually reached the ledger. Charges for deleted projects are not in it. */
export type RecordedTask = {
  entryId: number;
  actualUsd: number;
  chargedUsd: number;
  chargedByProject: ReadonlyMap<number, number>;
};

export type TaskRecordResult =
  | ({ status: "recorded" } & RecordedTask)
  /** The same task id was recorded before; nothing was written. */
  | { status: "duplicate" }
  /** Not even the cost without charges could be written. Keep the reservation. */
  | { status: "failed" };

function recordedFrom(
  entry: TaskLedgerEntry,
  charges: readonly LedgerCharge[],
  entryId: number,
): RecordedTask {
  const chargedByProject = new Map<number, number>();
  for (const charge of charges) {
    chargedByProject.set(
      charge.projectId,
      (chargedByProject.get(charge.projectId) ?? 0) + charge.chargedUsd,
    );
  }
  return {
    entryId,
    actualUsd: entry.costUsd,
    chargedUsd: charges.reduce((sum, charge) => sum + charge.chargedUsd, 0),
    chargedByProject,
  };
}

/**
 * Writes one task's ledger entry on its own, isolated from every other task.
 *
 * `onRecorded` runs with what was recorded, in the same transaction as the
 * entry on the first try (so a reservation settles in the same commit). After a
 * fallback the entry is committed first and `onRecorded` follows in a
 * transaction of its own; if that fails the result is `failed`, because the
 * reservation was not settled.
 */
export async function writeTaskResiliently(
  entry: TaskLedgerEntry,
  onRecorded?: (recorded: RecordedTask) => Promise<void>,
): Promise<TaskRecordResult> {
  const attempt = async (
    charges: readonly LedgerCharge[],
    settleInside: boolean,
  ): Promise<TaskRecordResult> =>
    inTransaction(async () => {
      const written = await writeLedgerEntry({
        provider: entry.provider,
        feature: entry.feature,
        endpoint: entry.endpoint,
        units: entry.units,
        costUsd: entry.costUsd,
        cached: false,
        externalTaskId: entry.externalTaskId,
        userId: entry.userId,
        actorReason: entry.actorReason,
        charges: [...charges],
        formerCharges: entry.charges.filter(
          (charge) => !charges.includes(charge),
        ),
      });
      if (!written.recorded) return { status: "duplicate" };
      const recorded = recordedFrom(entry, charges, written.entryId);
      if (settleInside) await onRecorded?.(recorded);
      return { status: "recorded", ...recorded };
    });

  const settleAfter = async (
    result: TaskRecordResult,
  ): Promise<TaskRecordResult> => {
    if (result.status !== "recorded" || !onRecorded) return result;
    try {
      await inTransaction(() => onRecorded(result));
      return result;
    } catch (error) {
      log.error(
        { err: error, endpoint: entry.endpoint },
        "recorded task could not be settled",
      );
      return { status: "failed" };
    }
  };

  try {
    return await attempt(entry.charges, true);
  } catch (error) {
    log.warn(
      { err: error, endpoint: entry.endpoint, task: entry.externalTaskId },
      "ledger write for a task failed; retrying without deleted projects",
    );
  }

  try {
    const existing = new Set(
      (
        await projectRepo.listIdentityByIds(
          entry.charges.map((charge) => charge.projectId),
        )
      ).map((project) => project.id),
    );
    return await settleAfter(
      await attempt(
        entry.charges.filter((charge) => existing.has(charge.projectId)),
        false,
      ),
    );
  } catch (error) {
    log.warn(
      { err: error, endpoint: entry.endpoint, task: entry.externalTaskId },
      "ledger write for a task failed again; recording its cost without charges",
    );
  }

  try {
    return await settleAfter(await attempt([], false));
  } catch (error) {
    log.error(
      { err: error, endpoint: entry.endpoint, task: entry.externalTaskId },
      "task could not be written to the cost ledger",
    );
    return { status: "failed" };
  }
}

/**
 * What a request that was sent without an answer (a timeout, a connection lost
 * after sending) may have cost. `estimatedUsd` is the EXPECTED cost of the
 * estimate, not a reported amount; the entry is marked by the endpoint suffix
 * `#unconfirmed` and carries no task id.
 */
export type UnconfirmedSpend = Omit<
  TaskLedgerEntry,
  "externalTaskId" | "costUsd"
> & {
  estimatedUsd: number;
};

/**
 * Books spend that may have happened. Limits and the admin cost view count it
 * like any other cost. Never throws.
 *
 * `onRecorded` settles the caller's reservation with what was recorded (see
 * `writeTaskResiliently`). Returns `complete: false` when the entry (or the
 * settlement) could not be written; the caller must then keep its reservation
 * until it expires. A repeated booking is not possible (no task id), so call it
 * once per possibly billed request.
 */
export async function recordUnconfirmedSpend(
  spend: UnconfirmedSpend,
  onRecorded?: (recorded: RecordedTask) => Promise<void>,
): Promise<{ complete: boolean }> {
  const { estimatedUsd, ...entry } = spend;
  const result = await writeTaskResiliently(
    {
      ...entry,
      endpoint: `${entry.endpoint}${UNCONFIRMED_ENDPOINT_SUFFIX}`,
      costUsd: estimatedUsd,
      externalTaskId: null,
    },
    onRecorded,
  );
  return { complete: result.status === "recorded" };
}
