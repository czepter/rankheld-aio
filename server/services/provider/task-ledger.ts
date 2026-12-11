import { componentLogger } from "#server/infra/logger";
import * as projectRepo from "#server/repositories/project.repo";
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
  UNCONFIRMED_ENDPOINT_SUFFIX,
  writeLedgerAdjustment,
  writeLedgerEntry,
} from "./ledger";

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

/** Which projects pay for a posted task, and how much each is charged. */
export type TaskCharge = { projectId: number; chargedUsd: number };

export function serpTaskCharges(
  task: Pick<PostedSerpTask, "hasOperator" | "depthForProject">,
  projectIds: readonly number[],
): TaskCharge[] {
  return projectIds.map((projectId) => ({
    projectId,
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
 * task is written on its own: charges for projects that no longer exist are
 * dropped, and a task that still cannot be written with charges is written
 * without them, so the provider cost is never lost. The result says whether
 * every task is in the ledger. When it is not, the caller must keep its
 * reservations (they expire on their own) rather than release money that was
 * spent.
 *
 * `onRecorded` runs after the tasks are written, with what was recorded. On
 * the single-transaction path it runs inside that transaction.
 */
export async function recordPostedSerpTasks(
  tasks: readonly PostedSerpTask[],
  payingProjects?: ReadonlyMap<number, readonly number[]>,
  onRecorded?: (recorded: RecordedSerpTasks) => Promise<void>,
): Promise<{ complete: boolean }> {
  if (tasks.length === 0) return { complete: true };

  let projectsByUnit: Map<number, number[]>;
  try {
    projectsByUnit = await resolvePayingProjects(tasks, payingProjects);
  } catch (error) {
    log.error(
      { err: error, tasks: tasks.map((task) => task.providerTaskId) },
      "payers of posted SERP tasks could not be read; recording without charges",
    );
    projectsByUnit = new Map();
  }

  try {
    await inTransaction(async () => {
      const recorded = emptyRecorded();
      for (const task of tasks) {
        await writeTask(task, projectsByUnit, recorded);
      }
      await onRecorded?.(recorded);
    });
    return { complete: true };
  } catch (error) {
    log.warn(
      { err: error, tasks: tasks.map((task) => task.providerTaskId) },
      "batch ledger write failed; writing task by task",
    );
  }

  const recorded = emptyRecorded();
  let complete = true;
  for (const task of tasks) {
    if (!(await writeTaskResiliently(task, projectsByUnit, recorded))) {
      complete = false;
    }
  }
  if (complete && onRecorded) {
    try {
      await inTransaction(() => onRecorded(recorded));
    } catch (error) {
      complete = false;
      log.error({ err: error }, "settling a recorded SERP batch failed");
    }
  }
  return { complete };
}

function emptyRecorded(): {
  chargedByProject: Map<number, number>;
  actualUsd: number;
} {
  return { chargedByProject: new Map(), actualUsd: 0 };
}

async function resolvePayingProjects(
  tasks: readonly PostedSerpTask[],
  payingProjects?: ReadonlyMap<number, readonly number[]>,
): Promise<Map<number, number[]>> {
  const projectsByUnit = new Map<number, number[]>();
  if (payingProjects) {
    for (const [unitId, projectIds] of payingProjects) {
      projectsByUnit.set(unitId, [...projectIds]);
    }
    return projectsByUnit;
  }
  const trackers = await trackedKeywordRepo.listActiveTrackersBySerpKeywordIds(
    tasks.map((task) => task.serpKeywordId),
  );
  for (const tracker of trackers) {
    const list = projectsByUnit.get(tracker.serpKeywordId) ?? [];
    list.push(tracker.projectId);
    projectsByUnit.set(tracker.serpKeywordId, list);
  }
  return projectsByUnit;
}

async function writeTask(
  task: PostedSerpTask,
  projectsByUnit: ReadonlyMap<number, readonly number[]>,
  recorded: { chargedByProject: Map<number, number>; actualUsd: number },
  onlyProjects?: ReadonlySet<number>,
): Promise<void> {
  const projectIds = (projectsByUnit.get(task.serpKeywordId) ?? []).filter(
    (id) => !onlyProjects || onlyProjects.has(id),
  );
  const charges = serpTaskCharges(task, projectIds);
  const written = await writeLedgerEntry({
    provider: PROVIDER,
    feature: "rank_tracking",
    endpoint: SERP_TASK_POST_PATH,
    units: 1,
    costUsd: task.costUsd ?? 0,
    cached: false,
    externalTaskId: task.providerTaskId,
    userId: null,
    actorReason: "serp-enqueue",
    charges,
  });
  if (!written.recorded) return;
  recorded.actualUsd += task.costUsd ?? 0;
  for (const charge of charges) {
    recorded.chargedByProject.set(
      charge.projectId,
      (recorded.chargedByProject.get(charge.projectId) ?? 0) +
        charge.chargedUsd,
    );
  }
}

/**
 * One task in a transaction of its own, three tries: as planned, without the
 * projects that no longer exist, and without any charge. Returns whether the
 * provider cost reached the ledger.
 */
async function writeTaskResiliently(
  task: PostedSerpTask,
  projectsByUnit: ReadonlyMap<number, readonly number[]>,
  recorded: { chargedByProject: Map<number, number>; actualUsd: number },
): Promise<boolean> {
  const attempt = async (onlyProjects?: ReadonlySet<number>) => {
    const part = emptyRecorded();
    await inTransaction(() =>
      writeTask(task, projectsByUnit, part, onlyProjects),
    );
    recorded.actualUsd += part.actualUsd;
    for (const [projectId, usd] of part.chargedByProject) {
      recorded.chargedByProject.set(
        projectId,
        (recorded.chargedByProject.get(projectId) ?? 0) + usd,
      );
    }
  };

  try {
    await attempt();
    return true;
  } catch (error) {
    log.warn(
      { err: error, providerTaskId: task.providerTaskId },
      "ledger write for a posted task failed; retrying without deleted projects",
    );
  }
  try {
    const planned = projectsByUnit.get(task.serpKeywordId) ?? [];
    const existing = new Set(
      (await projectRepo.listIdentityByIds([...planned])).map(
        (project) => project.id,
      ),
    );
    await attempt(existing);
    return true;
  } catch (error) {
    log.warn(
      { err: error, providerTaskId: task.providerTaskId },
      "ledger write for a posted task failed again; recording its cost without charges",
    );
  }
  try {
    await attempt(new Set());
    return true;
  } catch (error) {
    log.error(
      { err: error, providerTaskId: task.providerTaskId },
      "posted SERP task could not be written to the cost ledger",
    );
    return false;
  }
}

/**
 * A SERP batch whose answer never arrived (a timeout, a connection that broke
 * after sending) may have been billed. One entry per unit at its price keeps
 * that money in the books; the tasks themselves are picked up by the reconcile
 * sweep when they turn up. Entries carry no task id, so they never collide
 * with the real ones. Never throws.
 */
export async function recordUnconfirmedSerpTasks(
  units: readonly Pick<
    PostedSerpTask,
    "serpKeywordId" | "hasOperator" | "depthForProject"
  >[],
  payingProjects?: ReadonlyMap<number, readonly number[]>,
  onRecorded?: (recorded: RecordedSerpTasks) => Promise<void>,
): Promise<{ complete: boolean }> {
  if (units.length === 0) return { complete: true };
  let projectsByUnit: Map<number, number[]>;
  try {
    projectsByUnit = await resolvePayingProjects(
      units as readonly PostedSerpTask[],
      payingProjects,
    );
  } catch (error) {
    log.error(
      { err: error },
      "payers of an unconfirmed batch could not be read",
    );
    projectsByUnit = new Map();
  }

  const recorded = emptyRecorded();
  let complete = true;
  for (const unit of units) {
    const price = serpTaskUsd({
      depth: unit.depthForProject(0),
      hasOperator: unit.hasOperator,
    });
    const write = async (onlyProjects?: ReadonlySet<number>) => {
      const projectIds = (projectsByUnit.get(unit.serpKeywordId) ?? []).filter(
        (id) => !onlyProjects || onlyProjects.has(id),
      );
      const charges = serpTaskCharges(unit, projectIds);
      const written = await writeLedgerEntry({
        provider: PROVIDER,
        feature: "rank_tracking",
        endpoint: `${SERP_TASK_POST_PATH}${UNCONFIRMED_ENDPOINT_SUFFIX}`,
        units: 1,
        costUsd: price,
        cached: false,
        externalTaskId: null,
        userId: null,
        actorReason: "serp-enqueue",
        charges,
      });
      if (!written.recorded) return;
      recorded.actualUsd += price;
      for (const charge of charges) {
        recorded.chargedByProject.set(
          charge.projectId,
          (recorded.chargedByProject.get(charge.projectId) ?? 0) +
            charge.chargedUsd,
        );
      }
    };
    try {
      await inTransaction(() => write());
    } catch {
      try {
        await inTransaction(() => write(new Set()));
      } catch (error) {
        complete = false;
        log.error(
          { err: error, serpKeywordId: unit.serpKeywordId },
          "unconfirmed SERP task could not be written to the cost ledger",
        );
      }
    }
  }
  if (complete && onRecorded) {
    try {
      await inTransaction(() => onRecorded(recorded));
    } catch (error) {
      complete = false;
      log.error({ err: error }, "settling an unconfirmed SERP batch failed");
    }
  }
  return { complete };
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
): Promise<void> {
  if (tasks.length === 0) return;
  // Each task on its own: one that cannot be written must not take the others
  // (already posted and paid) down with it.
  for (const task of tasks) {
    try {
      const keywords = [...new Set(task.keywords)];
      if (keywords.length === 0) continue;
      const trackers = await trackedKeywordRepo.listActiveTrackersByKeywordUnit(
        { locationCode: task.locationCode, languageCode: task.languageCode },
        keywords,
      );
      const keywordsByProject = new Map<number, Set<string>>();
      const trackedKeywords = new Set<string>();
      for (const tracker of trackers) {
        trackedKeywords.add(tracker.normalizedKeyword);
        const set =
          keywordsByProject.get(tracker.projectId) ?? new Set<string>();
        set.add(tracker.normalizedKeyword);
        keywordsByProject.set(tracker.projectId, set);
      }

      const actual = task.costUsd ?? 0;
      // The charge base is the provider's cost; a post answer without a cost
      // falls back to the price table so projects are still charged.
      const chargeBase = task.costUsd ?? VOLUME_TASK_USD;
      const actualPart = actual / keywords.length;
      const chargePart = chargeBase / keywords.length;
      const tracked = trackedKeywords.size;
      const untracked = keywords.length - tracked;

      await inTransaction(async () => {
        if (tracked > 0) {
          await writeLedgerEntry({
            provider: PROVIDER,
            feature: "search_volume",
            endpoint: VOLUME_TASK_POST_PATH,
            units: tracked,
            costUsd: actualPart * tracked,
            cached: false,
            externalTaskId: task.providerTaskId,
            userId: null,
            actorReason: "serp-volume-enqueue",
            charges: [...keywordsByProject].map(([projectId, set]) => ({
              projectId,
              chargedUsd: chargePart * set.size,
            })),
          });
        }
        if (untracked > 0) {
          await writeLedgerEntry({
            provider: PROVIDER,
            feature: "search_volume",
            endpoint: VOLUME_TASK_POST_PATH,
            units: untracked,
            costUsd: actualPart * untracked,
            cached: false,
            externalTaskId: `${task.providerTaskId}:unassigned`,
            userId: null,
            actorReason: "serp-volume-enqueue",
            charges: [],
          });
        }
      });
    } catch (error) {
      log.error(
        { err: error, providerTaskId: task.providerTaskId },
        "posted volume task could not be written to the cost ledger",
      );
    }
  }
}

/**
 * A volume post whose answer never arrived may be billed. One system entry per
 * location/language group at the task price (no charges: nobody is known to
 * pay for a task that was never confirmed). Never throws.
 */
export async function recordUnconfirmedVolumeBatch(
  inputs: readonly { locationCode: number; languageCode: string }[],
): Promise<void> {
  const groups = new Set(
    inputs.map((input) => `${input.locationCode}:${input.languageCode}`),
  );
  for (const group of groups) {
    try {
      await inTransaction(() =>
        writeLedgerEntry({
          provider: PROVIDER,
          feature: "search_volume",
          endpoint: `${VOLUME_TASK_POST_PATH}${UNCONFIRMED_ENDPOINT_SUFFIX}`,
          units: 1,
          costUsd: VOLUME_TASK_USD,
          cached: false,
          externalTaskId: null,
          userId: null,
          actorReason: "serp-volume-enqueue",
          charges: [],
        }),
      );
    } catch (error) {
      log.error(
        { err: error, group },
        "unconfirmed volume task could not be written to the cost ledger",
      );
    }
  }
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
  if (resultCostUsd === null) return;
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
