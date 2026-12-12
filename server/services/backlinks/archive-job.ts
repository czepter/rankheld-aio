import { isDataForSeoConfigured } from "#server/infra/provider/dataforseo-http";
import { componentLogger } from "#server/infra/logger";
import { getRedis } from "#server/infra/redis";
import * as backlinkArchiveRunRepo from "#server/repositories/backlink-archive-run.repo";
import * as backlinkSnapshotRepo from "#server/repositories/backlink-snapshot.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as spendSkipRepo from "#server/repositories/spend-skip.repo";
import { asSystem } from "#server/services/context";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { fetchBacklinkSummary } from "#server/services/provider/calls/backlinks";
import { ProviderError } from "#server/services/provider/errors";
import { isSpendLimitReachedError } from "#server/services/spend/errors";
import { spendPeriods } from "#server/services/spend/limits";
import type { BacklinkArchiveRunState } from "~~/shared/types/backlinks";
import {
  isArchiveDue,
  utcDayOf,
  type BacklinkArchiveInterval,
} from "~~/shared/utils/backlink-archive";

import { BacklinksGateError } from "./errors";
import {
  failureCode,
  isBacklinksEnabled,
  translateBacklinkFailure,
} from "./gate";
import { ownHostOf } from "./own-domain";
import { writeSummarySnapshot } from "./snapshots";

const log = componentLogger("backlinkArchive");

/**
 * The cron side of the archive (RANKH-54): which projects are due, and one
 * project's scheduled snapshot.
 *
 * Money rules, because this is paid work nobody watches:
 * - One paid request per project and UTC day at most. The claim row
 *   (`backlink_archive_runs`) is written before the request is sent, so a retry
 *   of the job, a stalled job that BullMQ starts again and a second cron run all
 *   find it and send nothing. A request that may have been billed (a timeout, a
 *   billed failure) is never repeated the same day.
 * - The job never retries itself (queue `attempts: 1`) and ends in a state that
 *   says what happened.
 * - After a failure that every project would meet (account without the
 *   backlinks product, no balance, no credentials) the run stops: a halt flag
 *   keeps the remaining jobs of the next hour from asking.
 * - The spend class is `scheduled` (feature `backlink_archive`): a project over
 *   its limit gets no request and one `spend_skips` row.
 */

/** Redis key the first instance-wide failure sets, so the other jobs do not ask. */
export const BACKLINK_ARCHIVE_HALT_KEY = "backlink-archive:halt";
const HALT_SECONDS = 60 * 60;

async function isHalted(): Promise<boolean> {
  try {
    return (await getRedis().exists(BACKLINK_ARCHIVE_HALT_KEY)) > 0;
  } catch {
    // Without Redis there is no flag; the claim still keeps it to one request a day.
    return false;
  }
}

async function halt(reason: string): Promise<void> {
  try {
    await getRedis().set(BACKLINK_ARCHIVE_HALT_KEY, reason, "EX", HALT_SECONDS);
  } catch (error) {
    log.warn({ err: error }, "could not set the backlink archive halt flag");
  }
}

export type DueProject = { id: number; cuid: string };

/**
 * The projects that are due today: switched on, no scheduled snapshot in the
 * last 7 days (weekly) or today (daily), and no run of the day that may have
 * been billed. The job re-checks all of it, so a late job or a repeated
 * fan-out is harmless.
 */
export async function listDueBacklinkArchives(
  now: Date = new Date(),
): Promise<DueProject[]> {
  const today = utcDayOf(now);
  const candidates = await projectRepo.listWithBacklinkArchive();
  const ids = candidates.map((project) => project.id);
  const [last, blocked] = await Promise.all([
    backlinkSnapshotRepo.lastScheduledDays(ids),
    backlinkArchiveRunRepo.listBlockedProjectIds(ids, today),
  ]);
  return candidates
    .filter(
      (project) =>
        !blocked.has(project.id) &&
        isArchiveDue(project.interval, last.get(project.id) ?? null, today),
    )
    .map(({ id, cuid }) => ({ id, cuid }));
}

type Refusal = {
  state: Exclude<BacklinkArchiveRunState, "started" | "done" | "failed">;
  reason: "disabled" | "not_configured" | "halted";
};

async function refusalOf(): Promise<Refusal | null> {
  if (!(await isBacklinksEnabled())) {
    return { state: "skipped_disabled", reason: "disabled" };
  }
  if (!isDataForSeoConfigured()) {
    return { state: "skipped_provider", reason: "not_configured" };
  }
  if (await isHalted()) {
    return { state: "skipped_provider", reason: "halted" };
  }
  return null;
}

export type ArchiveJobResult =
  | { status: "recorded"; day: string }
  | {
      status: "skipped";
      reason:
        | "off"
        | "not_due"
        | "claimed"
        | "disabled"
        | "not_configured"
        | "halted"
        | "spend_limit"
        | "not_activated"
        | "project_gone";
    };

async function end(
  projectId: number,
  day: string,
  state: Exclude<BacklinkArchiveRunState, "started">,
  code: string | null,
): Promise<void> {
  try {
    await backlinkArchiveRunRepo.finish(projectId, day, state, code);
  } catch (error) {
    // The claim stays `started`, which blocks the day: the safe side.
    log.error(
      { err: error, projectId, state },
      "could not record the archive run",
    );
  }
}

/**
 * One project's scheduled snapshot. Throws after recording when the provider
 * failed, so the job shows red once (no retry follows); a skip is a result,
 * not an error.
 */
export async function runBacklinkArchiveFor(
  projectCuid: string,
  now: Date = new Date(),
): Promise<ArchiveJobResult> {
  const actor = asSystem("backlink-archive");
  let project;
  try {
    project = await requireOwnedProject(actor, projectCuid);
  } catch {
    return { status: "skipped", reason: "project_gone" };
  }
  const interval: BacklinkArchiveInterval = project.backlinkArchiveInterval;
  if (interval === "off") return { status: "skipped", reason: "off" };

  const day = utcDayOf(now);
  const last = (await backlinkSnapshotRepo.lastScheduledDays([project.id])).get(
    project.id,
  );
  if (!isArchiveDue(interval, last ?? null, day)) {
    return { status: "skipped", reason: "not_due" };
  }

  // Nothing is sent without the switch, the credentials and a healthy account.
  // Each refusal is recorded as a skip of the day (a later run may replace it).
  const refusal = await refusalOf();
  if (refusal) {
    if (await backlinkArchiveRunRepo.claim(project.id, day)) {
      await end(project.id, day, refusal.state, refusal.reason);
    }
    return { status: "skipped", reason: refusal.reason };
  }

  if (!(await backlinkArchiveRunRepo.claim(project.id, day))) {
    return { status: "skipped", reason: "claimed" };
  }

  let result;
  try {
    result = await fetchBacklinkSummary(
      { actor, projectCuid: project.cuid, feature: "backlink_archive" },
      {
        target: { host: ownHostOf(project), path: "", scope: "subdomains" },
        includeSpam: true,
      },
      { cache: "refresh" },
    );
  } catch (raw) {
    const error = translateBacklinkFailure(raw);
    if (isSpendLimitReachedError(raw)) {
      await spendSkipRepo.recordSkips(
        [
          {
            projectId: project.id,
            feature: "backlink_archive",
            scope: raw.scope,
            periodStart: spendPeriods(now).monthStart,
            units: 1,
          },
        ],
        now,
      );
      await end(project.id, day, "skipped_spend", raw.scope);
      return { status: "skipped", reason: "spend_limit" };
    }
    if (error instanceof BacklinksGateError) {
      await halt(error.code);
      await end(project.id, day, "skipped_not_activated", error.code);
      return { status: "skipped", reason: "not_activated" };
    }
    if (error instanceof ProviderError) {
      if (
        error.code === "provider_out_of_balance" ||
        error.code === "provider_not_configured"
      ) {
        await halt(error.code);
      }
      // A request that may have been billed blocks the rest of the day; one
      // that is known to have cost nothing may be tried again by a later run.
      await end(
        project.id,
        day,
        error.possiblyBilled ? "failed" : "skipped_provider",
        error.code,
      );
      throw error;
    }
    await end(project.id, day, "failed", failureCode(error));
    throw error;
  }

  const hasData = ["backlinks", "referringDomains", "referringPages"].some(
    (key) => (result.data.values[key as "backlinks"] ?? 0) > 0,
  );
  try {
    await writeSummarySnapshot({
      projectId: project.id,
      day,
      source: "scheduled",
      values: result.data.found && hasData ? result.data.values : null,
      ledgerEntryId: result.ledgerEntryId > 0 ? result.ledgerEntryId : null,
    });
  } catch (error) {
    // Paid and lost: say so with the figures, so they can be put back by hand.
    log.error(
      { err: error, projectId: project.id, day, values: result.data.values },
      "paid backlink snapshot could not be stored",
    );
    await end(project.id, day, "failed", "snapshot_not_stored");
    throw error;
  }
  await end(project.id, day, "done", null);
  return { status: "recorded", day };
}
