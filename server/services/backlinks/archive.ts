import * as backlinkArchiveRunRepo from "#server/repositories/backlink-archive-run.repo";
import * as backlinkSnapshotRepo from "#server/repositories/backlink-snapshot.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { fetchBacklinkHistory } from "#server/services/provider/calls/backlinks";
import { BACKLINKS_NOT_ACTIVATED_STATUS } from "#server/services/provider/calls/backlinks-price";
import { ProviderError } from "#server/services/provider/errors";
import type { ProviderCallContext } from "#server/services/provider/types";
import { ServiceError } from "#server/services/errors";
import type {
  BacklinkArchiveChangeResult,
  BacklinkArchiveEstimate,
  BacklinkArchiveRunState,
  BacklinkArchiveStatus,
  BacklinkHistoryPoint,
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
  BACKLINK_HISTORY_FROM,
  BACKLINK_HISTORY_MONTHS,
  BACKLINK_PRICES,
} from "~~/shared/utils/backlink-prices";
import {
  ZERO_COST_ESTIMATE,
  type CostEstimate,
} from "~~/shared/utils/cost-estimate";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";

import {
  assertBacklinksEnabled,
  billedUsdOf,
  translateBacklinkFailure,
} from "./gate";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  confirmedCeiling,
  confirmRequired,
  hideEstimate,
  hidingAmounts,
} from "#server/services/spend/owner-amounts";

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

/** `YYYY-MM-DD` that is a real day: 2026-02-31 is not. */
function isCalendarDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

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
) {
  const estimate = await priceBacklinkArchive(actor, projectCuid, interval);
  const visible = await amountsVisibleTo(actor);
  return {
    ...hideEstimate(estimate, visible),
    seed: hideEstimate(estimate.seed, visible),
    monthly: hideEstimate(estimate.monthly, visible),
  };
}

/** The same with the real figures, for the checks. */
async function priceBacklinkArchive(
  actor: Actor,
  projectCuid: string,
  interval: BacklinkArchiveInterval,
): Promise<BacklinkArchiveEstimate> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  await assertBacklinksEnabled();
  const current = project.backlinkArchiveInterval;
  const needsSeed = current === "off" && interval !== "off";
  const raises = INTERVAL_RANK[interval] > INTERVAL_RANK[current];

  const seedParams = {
    host: ownHostOf(project),
    dateFrom: BACKLINK_HISTORY_FROM,
  };
  const seedCtx = seedContext(actor, project.cuid);
  const seedPrice = needsSeed
    ? await fetchBacklinkHistory.estimate(seedCtx, seedParams)
    : { ...ZERO_COST_ESTIMATE, cached: false };
  // A seed held back after a billed failure is not sent: say so.
  const seedBlocked =
    needsSeed &&
    !seedPrice.cached &&
    (await fetchBacklinkHistory.blocked(seedCtx, seedParams));
  const seed = seedBlocked
    ? {
        ...seedPrice,
        assumptions: [
          ...seedPrice.assumptions,
          { key: "retryBlocked" as const },
        ],
      }
    : seedPrice;
  const monthly = monthlyEstimate(interval);
  const recurring = raises ? monthly : ZERO_COST_ESTIMATE;

  return {
    expectedUsd: roundUsd(seed.expectedUsd + recurring.expectedUsd),
    maxUsd: roundUsd(seed.maxUsd + recurring.maxUsd),
    units: seed.units + recurring.units,
    assumptions: [
      ...(needsSeed ? [{ key: "backlinkArchiveSeed" as const }] : []),
      ...(seedBlocked ? [{ key: "retryBlocked" as const }] : []),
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
 * A refusal the provider made at no cost: its own error for the request (a
 * target it has no history for, for example a subdomain), nothing billed. The
 * archive can start without the seed then; every other failure (the account, a
 * limit, a timeout, anything that may have been billed) stops the switch.
 */
function refusedAtNoCost(error: unknown): boolean {
  return (
    error instanceof ProviderError &&
    error.code === "provider_failed" &&
    !error.possiblyBilled &&
    (error.billedUsd ?? 0) === 0 &&
    error.providerStatusCode !== null &&
    error.providerStatusCode >= 40000 &&
    error.providerStatusCode < 50000 &&
    error.providerStatusCode !== BACKLINKS_NOT_ACTIVATED_STATUS
  );
}

/** The months the seed stores: the last year, from the first month with any link on. */
function seedPoints(points: readonly BacklinkHistoryPoint[], now: Date) {
  const firstMonth = historyDateFrom(now, BACKLINK_HISTORY_MONTHS).slice(0, 7);
  const recent = points.filter((point) => point.month >= firstMonth);
  const first = recent.findIndex(
    (point) => (point.backlinks ?? 0) > 0 || (point.referringDomains ?? 0) > 0,
  );
  return first < 0 ? [] : recent.slice(first);
}

/**
 * Switches the archive. Turning it on (or up) is recurring paid work, so it
 * needs the amount the user saw as `maxCostUsd` (400 `confirm_required`
 * without it, 422 `cost_above_max` when the price moved). Off to on first
 * asks the provider for the monthly history and stores it; when that fails
 * the interval stays as it was and nothing is stored, except when the
 * provider refuses the history at no cost (the archive starts without a seed).
 *
 * Switching down or off is free, keeps every snapshot, needs no switch and no
 * credentials, and always wins: every change raises the project's archive
 * version, and the write that follows the seed request happens only if the
 * version is unchanged (409 `archive_changed` otherwise; the months the seed
 * paid for are kept).
 */
export async function setBacklinkArchive(
  actor: Actor,
  projectCuid: string,
  input: {
    interval: BacklinkArchiveInterval;
    maxCostUsd?: number;
    /** Instead of `maxCostUsd`, by a caller who may not see amounts. */
    confirmed?: boolean;
  },
): Promise<BacklinkArchiveChangeResult> {
  return hidingAmounts(actor, () =>
    changeBacklinkArchive(actor, projectCuid, input),
  );
}

async function changeBacklinkArchive(
  actor: Actor,
  projectCuid: string,
  input: {
    interval: BacklinkArchiveInterval;
    maxCostUsd?: number;
    confirmed?: boolean;
  },
): Promise<BacklinkArchiveChangeResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  if (!isBacklinkArchiveInterval(input.interval)) {
    throw badRequest(
      "invalid_interval",
      `The interval is one of ${BACKLINK_ARCHIVE_INTERVALS.join(", ")}`,
    );
  }
  const showAmounts = await amountsVisibleTo(actor);
  const current = project.backlinkArchiveInterval;
  const interval = input.interval;
  const free = {
    interval,
    seededMonths: 0,
    seedSkipped: false,
    costUsd: showAmounts ? 0 : null,
  };
  // Off is also written when it already is: it raises the version, so an
  // "off" sent while a seed request runs wins over the switch-on that waits.
  if (interval === current && interval !== "off") return free;

  const needsSeed = current === "off";
  const raises = INTERVAL_RANK[interval] > INTERVAL_RANK[current];
  if (!raises) {
    // Down or off: always possible, whatever the instance switch says.
    await projectRepo.updateBacklinkArchiveIntervalById(project.id, interval);
    return free;
  }

  await assertBacklinksEnabled();
  const estimate = await priceBacklinkArchive(actor, projectCuid, interval);
  const ceiling = confirmedCeiling(input, estimate, showAmounts);
  if (ceiling === undefined) {
    throw confirmRequired(
      "Confirm the cost of recording first",
      estimate,
      showAmounts,
    );
  }
  const budget = new RunBudget(ceiling);
  budget.assertCovers(estimate.maxUsd);

  const version = project.backlinkArchiveVersion;
  let seededMonths = 0;
  let seedSkipped = false;
  let written = true;
  if (needsSeed) {
    let seed;
    try {
      seed = await fetchBacklinkHistory(
        seedContext(actor, project.cuid),
        { host: ownHostOf(project), dateFrom: BACKLINK_HISTORY_FROM },
        { maxCostUsd: budget.remaining() },
      );
    } catch (error) {
      if (!refusedAtNoCost(error)) {
        budget.add(billedUsdOf(error));
        throw translateBacklinkFailure(error);
      }
      seedSkipped = true;
    }
    if (seed) {
      budget.add(seed.costUsd);
      const points = seedPoints(seed.data.points, new Date());
      const ledgerEntryId =
        seed.cached || seed.ledgerEntryId <= 0 ? null : seed.ledgerEntryId;
      await inTransaction(async () => {
        seededMonths = await writeProviderMonths({
          projectId: project.id,
          points,
          ledgerEntryId,
        });
        written = await projectRepo.updateBacklinkArchiveIntervalById(
          project.id,
          interval,
          version,
        );
      });
    } else {
      written = await projectRepo.updateBacklinkArchiveIntervalById(
        project.id,
        interval,
        version,
      );
    }
  } else {
    written = await projectRepo.updateBacklinkArchiveIntervalById(
      project.id,
      interval,
      version,
    );
  }
  if (!written) {
    throw new ServiceError(
      409,
      "The archive was changed while it was being switched on",
      { code: "archive_changed", seededMonths },
    );
  }
  return {
    interval,
    seededMonths,
    seedSkipped,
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
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  await assertBacklinksEnabled();
  for (const day of [range.from, range.to]) {
    if (day !== undefined && !isCalendarDay(day)) {
      throw badRequest(
        "invalid_range",
        "A day is written YYYY-MM-DD and exists",
      );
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
