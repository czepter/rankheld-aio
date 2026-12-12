import * as backlinkArchiveRunRepo from "#server/repositories/backlink-archive-run.repo";
import * as backlinkSnapshotRepo from "#server/repositories/backlink-snapshot.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import type { Actor } from "#server/services/context";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { fetchBacklinkHistory } from "#server/services/provider/calls/backlinks";
import type { ProviderCallContext } from "#server/services/provider/types";
import { ServiceError } from "#server/services/errors";
import type {
  BacklinkArchiveChangeResult,
  BacklinkArchiveEstimate,
  BacklinkArchiveRunState,
  BacklinkArchiveStatus,
  BacklinkSnapshot,
} from "~~/shared/types/backlinks";
import {
  BACKLINK_ARCHIVE_INTERVALS,
  archiveMonthlyCostUsd,
  historyDateFrom,
  isBacklinkArchiveInterval,
  type BacklinkArchiveInterval,
  type BacklinkSnapshotSource,
} from "~~/shared/utils/backlink-archive";
import {
  BACKLINK_HISTORY_MONTHS,
  BACKLINK_PRICES,
} from "~~/shared/utils/backlink-prices";
import {
  ZERO_COST_ESTIMATE,
  type CostEstimate,
} from "~~/shared/utils/cost-estimate";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";

import {
  amountsVisibleTo,
  assertBacklinksEnabled,
  billedUsdOf,
  translateBacklinkFailure,
} from "./gate";
import { badRequest } from "./input";
import { ownHostOf } from "./own-domain";
import { RunBudget } from "./run-budget";
import { writeProviderMonths } from "./snapshots";

/**
 * The archive of the project's own domain (RANKH-54): its switch, its price
 * and its reading. Recording itself is the cron's job (`archive-job.ts`).
 *
 * Off by default, because it spends money on a schedule: switching it on is a
 * priced step the owner confirms, and the first thing it does is one history
 * request that seeds the table with the provider's monthly points. Nothing is
 * stored before that request has answered.
 */

const INTERVAL_RANK: Record<BacklinkArchiveInterval, number> = {
  off: 0,
  weekly: 1,
  daily: 2,
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function seedContext(actor: Actor, projectCuid: string): ProviderCallContext {
  // The seed is the user's own request: feature `backlinks`, class ad hoc.
  return { actor, projectCuid, feature: "backlinks" };
}

function monthlyEstimate(interval: BacklinkArchiveInterval): CostEstimate {
  const cost = archiveMonthlyCostUsd(interval);
  return {
    expectedUsd: cost.expectedUsd,
    maxUsd: cost.maxUsd,
    units: cost.runs,
    assumptions:
      interval === "off"
        ? []
        : [
            {
              key: "backlinkArchiveRuns",
              params: { interval, runs: cost.runs },
            },
          ],
    pricesAsOf: BACKLINK_PRICES.asOf,
  };
}

/**
 * What switching the archive to `interval` costs now: the seed (one history
 * request, only when it goes from off to on, 0 when the cache answers it) and,
 * when the change raises the recording frequency, the first month of
 * snapshots at the worst case. The recurring part is returned apart as
 * `monthly`, an average and a worst month, for the "expected cost per month"
 * line. Nothing is sent or written.
 */
export async function estimateBacklinkArchive(
  actor: Actor,
  projectCuid: string,
  interval: BacklinkArchiveInterval,
): Promise<BacklinkArchiveEstimate> {
  const project = await requireOwnedProject(actor, projectCuid);
  await assertBacklinksEnabled();
  const current = project.backlinkArchiveInterval;
  const needsSeed = current === "off" && interval !== "off";
  const raises = INTERVAL_RANK[interval] > INTERVAL_RANK[current];

  const seed = needsSeed
    ? await fetchBacklinkHistory.estimate(seedContext(actor, project.cuid), {
        host: ownHostOf(project),
        dateFrom: historyDateFrom(new Date(), BACKLINK_HISTORY_MONTHS),
      })
    : { ...ZERO_COST_ESTIMATE, cached: false };
  const monthly = monthlyEstimate(interval);
  const recurring = raises ? monthly : ZERO_COST_ESTIMATE;

  return {
    expectedUsd: roundUsd(seed.expectedUsd + recurring.expectedUsd),
    maxUsd: roundUsd(seed.maxUsd + recurring.maxUsd),
    units: seed.units + recurring.units,
    assumptions: [
      ...(needsSeed ? [{ key: "backlinkArchiveSeed" }] : []),
      ...recurring.assumptions,
    ],
    pricesAsOf: BACKLINK_PRICES.asOf,
    cached: seed.cached,
    interval,
    seed,
    monthly,
  };
}

/**
 * Switches the archive. Turning it on (or up) is recurring paid work, so it
 * needs the amount the user saw as `maxCostUsd` (400 `confirm_required`
 * without it, 422 `cost_above_max` when the price moved). Off to on first
 * asks the provider for the monthly history and stores it; when that fails
 * the interval stays as it was and nothing is stored. Switching down or off
 * is free and keeps every snapshot.
 */
export async function setBacklinkArchive(
  actor: Actor,
  projectCuid: string,
  input: { interval: BacklinkArchiveInterval; maxCostUsd?: number },
): Promise<BacklinkArchiveChangeResult> {
  const project = await requireOwnedProject(actor, projectCuid);
  await assertBacklinksEnabled();
  if (!isBacklinkArchiveInterval(input.interval)) {
    throw badRequest(
      "invalid_interval",
      `The interval is one of ${BACKLINK_ARCHIVE_INTERVALS.join(", ")}`,
    );
  }
  const showAmounts = await amountsVisibleTo(actor);
  const current = project.backlinkArchiveInterval;
  const interval = input.interval;
  if (interval === current) {
    return { interval, seededMonths: 0, costUsd: showAmounts ? 0 : null };
  }

  const needsSeed = current === "off";
  const raises = INTERVAL_RANK[interval] > INTERVAL_RANK[current];
  if (!needsSeed && !raises) {
    await projectRepo.updateBacklinkArchiveIntervalById(project.id, interval);
    return { interval, seededMonths: 0, costUsd: showAmounts ? 0 : null };
  }

  const estimate = await estimateBacklinkArchive(actor, projectCuid, interval);
  if (input.maxCostUsd === undefined) {
    throw new ServiceError(400, "Confirm the cost of recording first", {
      code: "confirm_required",
      expectedUsd: estimate.expectedUsd,
      maxUsd: estimate.maxUsd,
    });
  }
  const budget = new RunBudget(input.maxCostUsd);
  budget.assertCovers(estimate.maxUsd);

  let seededMonths = 0;
  if (needsSeed) {
    let seed;
    try {
      seed = await fetchBacklinkHistory(
        seedContext(actor, project.cuid),
        {
          host: ownHostOf(project),
          dateFrom: historyDateFrom(new Date(), BACKLINK_HISTORY_MONTHS),
        },
        { maxCostUsd: budget.remaining() },
      );
    } catch (error) {
      budget.add(billedUsdOf(error));
      throw translateBacklinkFailure(error);
    }
    budget.add(seed.costUsd);
    const points = seed.data.points.filter(
      (point) =>
        (point.backlinks ?? 0) > 0 || (point.referringDomains ?? 0) > 0,
    );
    await inTransaction(async () => {
      seededMonths = await writeProviderMonths({
        projectId: project.id,
        points,
        ledgerEntryId:
          seed.cached || seed.ledgerEntryId <= 0 ? null : seed.ledgerEntryId,
      });
      await projectRepo.updateBacklinkArchiveIntervalById(project.id, interval);
    });
  } else {
    await projectRepo.updateBacklinkArchiveIntervalById(project.id, interval);
  }
  return {
    interval,
    seededMonths,
    costUsd: showAmounts ? budget.total : null,
  };
}

function toSnapshot(
  row: backlinkSnapshotRepo.BacklinkSnapshotRow,
): BacklinkSnapshot {
  return {
    day: row.day,
    source: row.source as BacklinkSnapshotSource,
    backlinks: row.backlinks,
    referringDomains: row.referringDomains,
    referringPages: row.referringPages,
    rank: row.rank,
    backlinksSpamScore: row.backlinksSpamScore,
    targetSpamScore: row.targetSpamScore,
    brokenBacklinks: row.brokenBacklinks,
    brokenPages: row.brokenPages,
    newBacklinks: row.newBacklinks,
    lostBacklinks: row.lostBacklinks,
    newReferringDomains: row.newReferringDomains,
    lostReferringDomains: row.lostReferringDomains,
  };
}

/**
 * The recorded rows and the state of the archive. Never calls the provider and
 * never pays, so reopening a page always works, whatever the limits say.
 */
export async function getBacklinkArchive(
  actor: Actor,
  projectCuid: string,
  range: { from?: string; to?: string } = {},
): Promise<BacklinkArchiveStatus> {
  const project = await requireOwnedProject(actor, projectCuid);
  await assertBacklinksEnabled();
  for (const day of [range.from, range.to]) {
    if (day !== undefined && !DAY.test(day)) {
      throw badRequest("invalid_range", "A day is written YYYY-MM-DD");
    }
  }
  const [rows, since, last] = await Promise.all([
    backlinkSnapshotRepo.listRange(
      project.id,
      range.from ?? null,
      range.to ?? null,
    ),
    backlinkSnapshotRepo.firstScheduledDay(project.id),
    backlinkArchiveRunRepo.findLatest(project.id),
  ]);
  return {
    interval: project.backlinkArchiveInterval,
    scheduledSince: since,
    lastRun: last
      ? {
          day: last.day,
          state: last.state as BacklinkArchiveRunState,
          code: last.code,
        }
      : null,
    snapshots: rows.map(toSnapshot),
  };
}
