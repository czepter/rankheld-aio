import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { spendGuard } from "#server/services/spend/guard";
import { VOLUME_TASK_USD } from "~~/shared/utils/serp-cost-prices";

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
  /** `locationCode:languageCode` → projects that pay for the group's task. */
  payersByGroup: ReadonlyMap<string, ReadonlySet<number>>;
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
  for (const [index, key] of keys.entries()) {
    const inputs = groups.get(key)!;
    const first = inputs[0]!;
    const keywords = [...new Set(inputs.map((input) => input.keyword))];
    const trackers = await trackedKeywordRepo.listActiveTrackersByKeywordUnit(
      { locationCode: first.locationCode, languageCode: first.languageCode },
      keywords,
    );
    const keywordsByProject = new Map<number, Set<string>>();
    for (const tracker of trackers) {
      const set = keywordsByProject.get(tracker.projectId) ?? new Set<string>();
      set.add(tracker.normalizedKeyword);
      keywordsByProject.set(tracker.projectId, set);
    }
    items.push({
      unitId: index,
      actualUsd: VOLUME_TASK_USD,
      charges: [...keywordsByProject].map(([projectId, set]) => ({
        projectId,
        chargedUsd: (VOLUME_TASK_USD / keywords.length) * set.size,
      })),
    });
  }

  const reservation = await spendGuard.reserveRankChecks(
    items,
    new Date(),
    "search_volume",
  );

  const postable: VolumeFetchInput[] = [];
  const payersByGroup = new Map<string, ReadonlySet<number>>();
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
    payersByGroup.set(key, new Set(decision.payers));
    for (const refused of decision.refused) {
      skips.add(refused.projectId, refused.scope, index);
    }
  }

  return { postable, payersByGroup, ...reservationLifecycle(reservation) };
}
