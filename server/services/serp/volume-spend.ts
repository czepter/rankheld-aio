import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { spendGuard } from "#server/services/spend/guard";
import { VOLUME_TASK_USD } from "~~/shared/utils/serp-cost-prices";
import type { VolumeGroupPlan } from "#server/services/provider/task-ledger";

import { reservationLifecycle, type SkipCollector } from "./enqueue-spend";

import type { VolumeFetchInput } from "#server/workers/lib/serp/provider";

/**
 * The spend side of the search-volume post (RANKH-43): scheduled spend like the
 * rank checks. Each location/language group of a batch is one provider task.
 * Before the batch is posted every group is held against the instance limits,
 * and every project that tracks one of its keywords against its own limit.
 *
 * - An instance limit that holds refuses the group (not posted, a skip row
 *   without a project, the 100 % mail comes from the guard).
 * - A project over its limit is left out of the payers; the group is still
 *   posted when the instance or another tracker pays.
 * - A group nobody tracks needs only the instance limits.
 */

export type VolumeBatchPlan = {
  /** Inputs of the groups the provider may be asked for. */
  postable: VolumeFetchInput[];
  /**
   * `locationCode:languageCode` → who tracks and who pays for the group's task,
   * captured now. Passed to `recordPostedVolumeTasks`.
   */
  payersByGroup: ReadonlyMap<string, VolumeGroupPlan>;
  markPosted(): void;
  /** Settles the reservations from what the ledger recorded. */
  settle(recorded: {
    chargedByProject: ReadonlyMap<number, number>;
    actualUsd: number;
  }): Promise<void>;
  /** Gives back what is still held (never after an unsettled post) and sends the mails. */
  finish(): Promise<void>;
};

export const volumeGroupKey = (input: {
  locationCode: number;
  languageCode: string;
}) => `${input.locationCode}:${input.languageCode}`;

export async function planVolumeBatch(
  batch: readonly VolumeFetchInput[],
  skips: SkipCollector,
): Promise<VolumeBatchPlan> {
  const groups = new Map<string, VolumeFetchInput[]>();
  for (const input of batch) {
    const list = groups.get(volumeGroupKey(input)) ?? [];
    list.push(input);
    groups.set(volumeGroupKey(input), list);
  }
  const keys = [...groups.keys()];

  const items = [];
  /** Per group (same index as `keys`): the trackers as they are before the post. */
  const captured: VolumeGroupPlan[] = [];
  for (const [index, key] of keys.entries()) {
    const inputs = groups.get(key)!;
    const first = inputs[0]!;
    const keywords = [...new Set(inputs.map((input) => input.keyword))];
    const trackers = await trackedKeywordRepo.listActiveTrackersByKeywordUnit(
      { locationCode: first.locationCode, languageCode: first.languageCode },
      keywords,
    );
    const byProject = new Map<
      number,
      { projectId: number; ownerId: string; keywords: Set<string> }
    >();
    for (const { projectId, ownerId, normalizedKeyword } of trackers) {
      const payer = byProject.get(projectId) ?? {
        projectId,
        ownerId,
        keywords: new Set<string>(),
      };
      payer.keywords.add(normalizedKeyword);
      byProject.set(projectId, payer);
    }
    captured[index] = {
      trackedKeywords: new Set(trackers.map((t) => t.normalizedKeyword)),
      payers: [...byProject.values()],
    };
    items.push({
      unitId: index,
      actualUsd: VOLUME_TASK_USD,
      charges: [...byProject.values()].map((payer) => ({
        projectId: payer.projectId,
        ownerId: payer.ownerId,
        chargedUsd: (VOLUME_TASK_USD / keywords.length) * payer.keywords.size,
      })),
    });
  }

  const reservation = await spendGuard.reserveRankChecks(items, new Date(), {
    feature: "search_volume",
  });

  const postable: VolumeFetchInput[] = [];
  const payersByGroup = new Map<string, VolumeGroupPlan>();
  for (const [index, key] of keys.entries()) {
    const decision = reservation.decisions.get(index);
    if (!decision || !decision.admitted) {
      if (decision && decision.refused.length > 0) {
        skips.countUnit();
        for (const refused of decision.refused) {
          skips.add(refused.projectId, refused.scope, index);
        }
      } else if (decision?.instanceScope) {
        // Nobody tracks the group: only the instance limit held it back.
        skips.countUnit();
        skips.add(null, decision.instanceScope, index);
      }
      continue;
    }
    postable.push(...groups.get(key)!);
    const group = captured[index]!;
    payersByGroup.set(key, {
      ...group,
      payers: group.payers.filter((payer) =>
        decision.payers.includes(payer.projectId),
      ),
    });
    for (const refused of decision.refused) {
      skips.add(refused.projectId, refused.scope, index);
    }
  }

  return { postable, payersByGroup, ...reservationLifecycle(reservation) };
}
