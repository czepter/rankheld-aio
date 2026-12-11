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

import { writeLedgerAdjustment, writeLedgerEntry } from "./ledger";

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

/**
 * Writes the ledger for a batch of posted SERP tasks. `payingProjects` limits
 * who is charged per unit; without it every active tracker pays (what the
 * spend guard admits is decided by the caller).
 *
 * Idempotent per task id. Never throws into the enqueue job: the tasks are
 * already posted and billed, and failing the job would re-post and pay twice.
 */
export async function recordPostedSerpTasks(
  tasks: readonly PostedSerpTask[],
  payingProjects?: ReadonlyMap<number, readonly number[]>,
  /**
   * Runs inside the ledger transaction with what was recorded, so the spend
   * reservations of the batch are settled in the same commit as the entries.
   */
  onRecorded?: (recorded: {
    chargedByProject: ReadonlyMap<number, number>;
    actualUsd: number;
  }) => Promise<void>,
): Promise<void> {
  if (tasks.length === 0) return;
  try {
    const trackers = payingProjects
      ? null
      : await trackedKeywordRepo.listActiveTrackersBySerpKeywordIds(
          tasks.map((task) => task.serpKeywordId),
        );
    const projectsByUnit = new Map<number, number[]>();
    if (payingProjects) {
      for (const [unitId, projectIds] of payingProjects) {
        projectsByUnit.set(unitId, [...projectIds]);
      }
    } else {
      for (const tracker of trackers ?? []) {
        const list = projectsByUnit.get(tracker.serpKeywordId) ?? [];
        list.push(tracker.projectId);
        projectsByUnit.set(tracker.serpKeywordId, list);
      }
    }

    await inTransaction(async () => {
      const chargedByProject = new Map<number, number>();
      let actualUsd = 0;
      for (const task of tasks) {
        const projectIds = projectsByUnit.get(task.serpKeywordId) ?? [];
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
        if (!written.recorded) continue;
        actualUsd += task.costUsd ?? 0;
        for (const charge of charges) {
          chargedByProject.set(
            charge.projectId,
            (chargedByProject.get(charge.projectId) ?? 0) + charge.chargedUsd,
          );
        }
      }
      await onRecorded?.({ chargedByProject, actualUsd });
    });
  } catch (error) {
    log.error(
      { err: error, tasks: tasks.map((task) => task.providerTaskId) },
      "posted SERP tasks could not be written to the cost ledger",
    );
  }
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
  try {
    for (const task of tasks) {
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
    }
  } catch (error) {
    log.error(
      { err: error, tasks: tasks.map((task) => task.providerTaskId) },
      "posted volume tasks could not be written to the cost ledger",
    );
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
