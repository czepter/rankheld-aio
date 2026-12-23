import { componentLogger } from "#server/infra/logger";
import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  SERP_TASK_POST_PATH,
  VOLUME_TASK_POST_PATH,
} from "#server/workers/lib/serp/dataforseo";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";
import { VOLUME_TASK_USD } from "~~/shared/utils/serp-cost-prices";
import { serpTaskUsd } from "~~/shared/utils/serp-cost-estimate";

import {
  createRollupBatch,
  writeLedgerAdjustment,
  writeLedgerEntry,
  type LedgerCharge,
} from "./ledger";
import {
  recordUnconfirmedSpend,
  writeTaskResiliently,
  type TaskLedgerEntry,
} from "./task-recording";

import type { VolumeTaskPost } from "#server/workers/lib/serp/provider";

const log = componentLogger("taskLedger");

const PROVIDER = "dataforseo" as const;

/**
 * The ledger for queued tasks: rank tracking and search volume (ADR-010).
 *
 * A task is paid when it is posted, so the ledger entry is written then:
 * one entry with the actual provider cost, and one charge for every project
 * that actively tracks the unit at that moment. The charge is what the task
 * would cost that project alone, at its own depth, from the price table, the
 * same function the estimates use. Nothing is divided; the charges add up to
 * more than the actual cost whenever a unit has more than one tracker, and the
 * difference is margin.
 */

export type PostedSerpTask = {
  providerTaskId: string;
  /** The `cost` of the task_post answer; null when the provider omitted it. */
  costUsd: number | null;
  serpKeywordId: number;
  /** Whether the keyword uses a search operator (price factor 5). */
  hasOperator: boolean;
  /**
   * The depth a tracker asks for, per project. Rank tracking measures every
   * unit at one instance depth today, so every project gets the same value;
   * RANKH-46 makes it a per-tracking setting and only this input changes.
   */
  depthForProject: (projectId: number) => number;
};

/** A project that pays for a task, with its owner when the task was posted. */
export type TaskPayer = { projectId: number; ownerId: string };

/** Which projects pay for a posted task, and how much each is charged. */
export type TaskCharge = LedgerCharge;

export function serpTaskCharges(
  task: Pick<PostedSerpTask, "hasOperator" | "depthForProject">,
  payers: readonly TaskPayer[],
): TaskCharge[] {
  return payers.map(({ projectId, ownerId }) => ({
    projectId,
    ownerId,
    chargedUsd: serpTaskUsd({
      depth: task.depthForProject(projectId),
      hasOperator: task.hasOperator,
    }),
  }));
}

/** What `recordPostedSerpTasks` wrote, for whoever settles reservations. */
export type RecordedSerpTasks = {
  chargedByProject: ReadonlyMap<number, number>;
  actualUsd: number;
};

const SERP_FEATURE = "rank_tracking";

function serpEntry(
  task: PostedSerpTask,
  projectsByUnit: ReadonlyMap<number, readonly TaskPayer[]>,
): TaskLedgerEntry {
  return {
    provider: PROVIDER,
    feature: SERP_FEATURE,
    endpoint: SERP_TASK_POST_PATH,
    units: 1,
    costUsd: task.costUsd ?? 0,
    externalTaskId: task.providerTaskId,
    userId: null,
    actorReason: "serp-enqueue",
    charges: serpTaskCharges(
      task,
      projectsByUnit.get(task.serpKeywordId) ?? [],
    ),
  };
}

/**
 * Writes the ledger for a batch of posted SERP tasks. `payingProjects` limits
 * who is charged per unit; without it every active tracker pays (what the
 * spend guard admits is decided by the caller).
 *
 * Idempotent per task id. Never throws into the enqueue job: the tasks are
 * already posted and billed, and failing the job would re-post and pay twice.
 *
 * The batch is written in one transaction. When that fails (a project deleted
 * while the batch was posted breaks the charge's foreign key, for one), every
 * task is written on its own with `writeTaskResiliently`: charges for projects
 * that no longer exist are dropped, and a task that still cannot be written
 * with charges is written without them, so the provider cost is never lost.
 * The result says whether every task is in the ledger. When it is not, the
 * caller must keep its reservations (they expire on their own) rather than
 * release money that was spent.
 *
 * `onRecorded` runs with what was recorded. On the single-transaction path it
 * runs inside that transaction.
 */
export async function recordPostedSerpTasks(
  tasks: readonly PostedSerpTask[],
  payingProjects?: ReadonlyMap<number, readonly TaskPayer[]>,
  onRecorded?: (recorded: RecordedSerpTasks) => Promise<void>,
): Promise<{ complete: boolean }> {
  if (tasks.length === 0) return { complete: true };
  try {
    return await recordPostedSerpTasksUnsafe(tasks, payingProjects, onRecorded);
  } catch (error) {
    log.error(
      { err: error, tasks: tasks.map((task) => task.providerTaskId) },
      "posted SERP tasks could not be written to the cost ledger",
    );
    return { complete: false };
  }
}

async function recordPostedSerpTasksUnsafe(
  tasks: readonly PostedSerpTask[],
  payingProjects?: ReadonlyMap<number, readonly TaskPayer[]>,
  onRecorded?: (recorded: RecordedSerpTasks) => Promise<void>,
): Promise<{ complete: boolean }> {
  const projectsByUnit = await payersOrNone(tasks, payingProjects);

  try {
    await inTransaction(async () => {
      const total = emptyTotal();
      // The daily rollups are written once per day, feature and project for the
      // whole batch, not once per task.
      const rollup = createRollupBatch();
      for (const task of tasks) {
        const entry = serpEntry(task, projectsByUnit);
        const written = await writeLedgerEntry(
          {
            ...entry,
            cached: false,
            charges: [...entry.charges],
          },
          new Date(),
          rollup,
        );
        if (written.recorded) addToTotal(total, entry);
      }
      await rollup.flush();
      await onRecorded?.(total);
    });
    return { complete: true };
  } catch (error) {
    log.warn(
      { err: error, tasks: tasks.map((task) => task.providerTaskId) },
      "batch ledger write failed; writing task by task",
    );
  }

  const total = emptyTotal();
  let complete = true;
  for (const task of tasks) {
    const result = await writeTaskResiliently(serpEntry(task, projectsByUnit));
    if (result.status === "recorded") addToTotal(total, result);
    else if (result.status === "failed") complete = false;
  }
  if (complete && onRecorded) {
    try {
      await inTransaction(() => onRecorded(total));
    } catch (error) {
      complete = false;
      log.error({ err: error }, "settling a recorded SERP batch failed");
    }
  }
  return { complete };
}

type Total = { chargedByProject: Map<number, number>; actualUsd: number };

function emptyTotal(): Total {
  return { chargedByProject: new Map(), actualUsd: 0 };
}

function addToTotal(
  total: Total,
  recorded: {
    costUsd?: number;
    actualUsd?: number;
    charges?: readonly LedgerCharge[];
    chargedByProject?: ReadonlyMap<number, number>;
  },
): void {
  total.actualUsd += recorded.actualUsd ?? recorded.costUsd ?? 0;
  const byProject =
    recorded.chargedByProject ??
    new Map(
      (recorded.charges ?? []).map((charge) => [
        charge.projectId,
        charge.chargedUsd,
      ]),
    );
  for (const [projectId, usd] of byProject) {
    total.chargedByProject.set(
      projectId,
      (total.chargedByProject.get(projectId) ?? 0) + usd,
    );
  }
}

async function payersOrNone(
  tasks: readonly Pick<PostedSerpTask, "serpKeywordId">[],
  payingProjects?: ReadonlyMap<number, readonly TaskPayer[]>,
): Promise<Map<number, TaskPayer[]>> {
  try {
    return await resolvePayingProjects(tasks, payingProjects);
  } catch (error) {
    log.error(
      { err: error },
      "payers of posted SERP tasks could not be read; recording without charges",
    );
    return new Map();
  }
}

async function resolvePayingProjects(
  tasks: readonly Pick<PostedSerpTask, "serpKeywordId">[],
  payingProjects?: ReadonlyMap<number, readonly TaskPayer[]>,
): Promise<Map<number, TaskPayer[]>> {
  const projectsByUnit = new Map<number, TaskPayer[]>();
  if (payingProjects) {
    for (const [unitId, payers] of payingProjects) {
      projectsByUnit.set(unitId, [...payers]);
    }
    return projectsByUnit;
  }
  const trackers = await trackedKeywordRepo.listActiveTrackersBySerpKeywordIds(
    tasks.map((task) => task.serpKeywordId),
  );
  for (const tracker of trackers) {
    const list = projectsByUnit.get(tracker.serpKeywordId) ?? [];
    list.push({ projectId: tracker.projectId, ownerId: tracker.ownerId });
    projectsByUnit.set(tracker.serpKeywordId, list);
  }
  return projectsByUnit;
}

/**
 * A SERP batch whose answer never arrived (a timeout, a connection that broke
 * after sending) may have been billed. One entry per unit at its price keeps
 * that money in the books (`recordUnconfirmedSpend`); the tasks themselves are
 * picked up by the reconcile sweep when they turn up. Entries carry no task id,
 * so they never collide with the real ones. Never throws.
 */
export async function recordUnconfirmedSerpTasks(
  units: readonly Pick<
    PostedSerpTask,
    "serpKeywordId" | "hasOperator" | "depthForProject"
  >[],
  payingProjects?: ReadonlyMap<number, readonly TaskPayer[]>,
  onRecorded?: (recorded: RecordedSerpTasks) => Promise<void>,
): Promise<{ complete: boolean }> {
  if (units.length === 0) return { complete: true };
  const projectsByUnit = await payersOrNone(units, payingProjects);

  const total = emptyTotal();
  let complete = true;
  for (const unit of units) {
    const charges = serpTaskCharges(
      unit,
      projectsByUnit.get(unit.serpKeywordId) ?? [],
    );
    // One instance depth for every project until RANKH-46: a unit has one price.
    const price = serpTaskUsd({
      depth: unit.depthForProject(0),
      hasOperator: unit.hasOperator,
    });
    let recordedHere: Parameters<typeof addToTotal>[1] | null = null;
    const { complete: ok } = await recordUnconfirmedSpend(
      {
        provider: PROVIDER,
        feature: SERP_FEATURE,
        endpoint: SERP_TASK_POST_PATH,
        units: 1,
        estimatedUsd: price,
        userId: null,
        actorReason: "serp-enqueue",
        charges,
      },
      async (recorded) => {
        recordedHere = recorded;
      },
    );
    if (ok && recordedHere) addToTotal(total, recordedHere);
    else complete = false;
  }
  if (complete && onRecorded) {
    try {
      await inTransaction(() => onRecorded(total));
    } catch (error) {
      complete = false;
      log.error({ err: error }, "settling an unconfirmed SERP batch failed");
    }
  }
  return { complete };
}

/** Who tracked and who pays for a volume group, captured before the post. */
export type VolumeGroupPlan = {
  /** Every keyword of the group that somebody tracked. */
  trackedKeywords: ReadonlySet<string>;
  /** The projects the spend guard admitted, with their tracked keywords. */
  payers: readonly (TaskPayer & { keywords: ReadonlySet<string> })[];
};

/** The plan of a group as the trackers look now: everybody pays. */
async function readVolumeGroup(task: VolumeTaskPost, keywords: string[]) {
  const trackers = await trackedKeywordRepo.listActiveTrackersByKeywordUnit(
    { locationCode: task.locationCode, languageCode: task.languageCode },
    keywords,
  );
  const payers = new Map<number, TaskPayer & { keywords: Set<string> }>();
  for (const { projectId, ownerId, normalizedKeyword } of trackers) {
    const payer = payers.get(projectId) ?? {
      projectId,
      ownerId,
      keywords: new Set<string>(),
    };
    payer.keywords.add(normalizedKeyword);
    payers.set(projectId, payer);
  }
  return {
    trackedKeywords: new Set(trackers.map((t) => t.normalizedKeyword)),
    payers: [...payers.values()],
  };
}

/**
 * Writes the ledger for posted search-volume tasks. A task's actual cost is
 * divided evenly over its keywords. Every project that actively tracks a unit
 * with that keyword, location and language (any device) is charged the full
 * part of that keyword, not a fraction of it, once per keyword it tracks. The
 * parts without a tracker become a `system` entry without charges.
 */
export async function recordPostedVolumeTasks(
  tasks: readonly VolumeTaskPost[],
  onRecorded?: (recorded: RecordedSerpTasks) => Promise<void>,
  /**
   * `locationCode:languageCode` → who pays for that task, as planned before the
   * post: a project deleted or transferred in between still costs its owner
   * then. Without it every project that tracks a keyword now pays.
   */
  groups?: ReadonlyMap<string, VolumeGroupPlan>,
): Promise<{ complete: boolean }> {
  if (tasks.length === 0) return { complete: true };
  const total = emptyTotal();
  let complete = true;
  // Each entry on its own (`writeTaskResiliently`): one that cannot be written
  // must not take the others (already posted and paid) down with it.
  for (const task of tasks) {
    try {
      const keywords = [...new Set(task.keywords)];
      if (keywords.length === 0) continue;
      const group =
        groups?.get(`${task.locationCode}:${task.languageCode}`) ??
        (await readVolumeGroup(task, keywords));
      // What each paying project tracks of this task's keywords.
      const payers = group.payers.flatMap((payer) => {
        const count = keywords.filter((k) => payer.keywords.has(k)).length;
        return count > 0 ? [{ ...payer, count }] : [];
      });

      const actual = task.costUsd ?? 0;
      // The charge base is the provider's cost; a post answer without a cost
      // falls back to the price table so projects are still charged.
      const chargeBase = task.costUsd ?? VOLUME_TASK_USD;
      const actualPart = actual / keywords.length;
      const chargePart = chargeBase / keywords.length;
      const tracked = keywords.filter((k) =>
        group.trackedKeywords.has(k),
      ).length;
      const untracked = keywords.length - tracked;

      const entries: TaskLedgerEntry[] = [];
      if (tracked > 0) {
        entries.push({
          provider: PROVIDER,
          feature: "search_volume",
          endpoint: VOLUME_TASK_POST_PATH,
          units: tracked,
          costUsd: actualPart * tracked,
          externalTaskId: task.providerTaskId,
          userId: null,
          actorReason: "serp-volume-enqueue",
          charges: payers.map(({ projectId, ownerId, count }) => ({
            projectId,
            ownerId,
            chargedUsd: chargePart * count,
          })),
        });
      }
      if (untracked > 0) {
        entries.push({
          provider: PROVIDER,
          feature: "search_volume",
          endpoint: VOLUME_TASK_POST_PATH,
          units: untracked,
          costUsd: actualPart * untracked,
          externalTaskId: `${task.providerTaskId}:unassigned`,
          userId: null,
          actorReason: "serp-volume-enqueue",
          charges: [],
        });
      }
      for (const entry of entries) {
        const result = await writeTaskResiliently(entry);
        if (result.status === "recorded") addToTotal(total, result);
        else if (result.status === "failed") complete = false;
      }
    } catch (error) {
      complete = false;
      log.error(
        { err: error, providerTaskId: task.providerTaskId },
        "posted volume task could not be written to the cost ledger",
      );
    }
  }
  if (complete && onRecorded) {
    try {
      await inTransaction(() => onRecorded(total));
    } catch (error) {
      complete = false;
      log.error({ err: error }, "settling a recorded volume batch failed");
    }
  }
  return { complete };
}

/**
 * A volume post whose answer never arrived may be billed. One system entry per
 * location/language group at the task price (no charges: nobody is known to
 * pay for a task that was never confirmed). Never throws.
 */
export async function recordUnconfirmedVolumeBatch(
  inputs: readonly { locationCode: number; languageCode: string }[],
  onRecorded?: (recorded: RecordedSerpTasks) => Promise<void>,
): Promise<{ complete: boolean }> {
  const groups = new Set(
    inputs.map((input) => `${input.locationCode}:${input.languageCode}`),
  );
  const total = emptyTotal();
  let complete = true;
  for (const _group of groups) {
    const { complete: ok } = await recordUnconfirmedSpend(
      {
        provider: PROVIDER,
        feature: "search_volume",
        endpoint: VOLUME_TASK_POST_PATH,
        units: 1,
        estimatedUsd: VOLUME_TASK_USD,
        userId: null,
        actorReason: "serp-volume-enqueue",
        charges: [],
      },
      async (recorded) => addToTotal(total, recorded),
    );
    if (!ok) complete = false;
  }
  if (complete && onRecorded) {
    try {
      await inTransaction(() => onRecorded(total));
    } catch (error) {
      complete = false;
      log.error({ err: error }, "settling an unconfirmed volume batch failed");
    }
  }
  return { complete };
}

/**
 * When the retrieved result reports a different cost than the post answer, an
 * adjustment entry carries the difference to the actual cost. Charges are not
 * adjusted: they come from the price table.
 *
 * The difference is taken against everything the ledger already holds for the
 * task (the entry plus earlier adjustments), so importing the same result twice
 * adds nothing. A task without an entry (posted before the ledger existed)
 * is skipped: there is no backfill.
 */
export async function adjustPostedSerpTaskCost(
  providerTaskId: string,
  resultCostUsd: number | null,
): Promise<void> {
  // Zero means "not reported" (a retrieved result usually carries no price):
  // it must never reduce a cost the post answer already recorded.
  if (resultCostUsd === null || resultCostUsd <= 0) return;
  try {
    const entry = await providerCostRepo.findEntryByExternalTaskId(
      PROVIDER,
      providerTaskId,
    );
    if (!entry) return;
    const adjustments = await providerCostRepo.sumAdjustments(entry.id);
    const delta = roundLedgerUsd(resultCostUsd - (entry.costUsd + adjustments));
    if (delta === 0) return;
    await inTransaction(() =>
      writeLedgerAdjustment(
        {
          id: entry.id,
          scope: entry.scope,
          provider: PROVIDER,
          feature: entry.feature,
          endpoint: entry.endpoint,
        },
        delta,
      ),
    );
  } catch (error) {
    log.error(
      { err: error, providerTaskId },
      "task cost adjustment could not be written to the cost ledger",
    );
  }
}
