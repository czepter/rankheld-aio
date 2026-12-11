import * as keyRepo from "#server/repositories/indexnow-key.repo";
import * as submissionRepo from "#server/repositories/indexnow-submission.repo";
import * as urlStateRepo from "#server/repositories/indexnow-url-state.repo";
import type { SystemContext } from "#server/services/context";
import { findProjectByIdAsSystem } from "#server/services/projects/ownership";
import { INDEXNOW_LOG_RETENTION_DAYS } from "~~/shared/utils/indexnow";

import { hostsFor, projectHosts, verifiedHosts } from "./hosts";
import {
  defaultDeps,
  dispatchCandidates,
  freshSitemapSince,
  recheckStaleHosts,
  type IndexNowDeps,
} from "./submit";

export type AutoSubmitOutcome =
  | { status: "skipped"; reason: "no_project" | "off" | "no_verified_host" }
  | {
      status: "done";
      sent: number;
      /** Left for tomorrow because of the daily limit. */
      deferred: number;
      dailyCap: number;
    };

export function startOfUtcDay(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

/**
 * Sends the sitemap's new and changed URLs of one project, oldest change
 * first, up to the daily limit (counted from all of the day's automatic rows,
 * whatever the answer was). The rest stays pending and is sent on a later day.
 * Only URLs of hosts with a confirmed key file are taken: the others cannot be
 * sent and must not use up the room.
 */
export async function runAutoSubmit(
  system: SystemContext,
  projectId: number,
  deps: IndexNowDeps = defaultDeps,
): Promise<AutoSubmitOutcome> {
  const project = await findProjectByIdAsSystem(system, projectId);
  if (!project) return { status: "skipped", reason: "no_project" };

  const row = await keyRepo.findByProjectId(project.id);
  if (!row?.autoSubmit) return { status: "skipped", reason: "off" };

  const now = deps.now();
  const since = freshSitemapSince(now);

  const hosts = await recheckStaleHosts(project, row, deps);
  const verified = verifiedHosts(hosts);
  if (verified.length === 0) {
    // Say so in the log, so the page can show why nothing went out.
    const waiting = await urlStateRepo.countPending(
      project.id,
      since,
      projectHosts(project.rootUrl),
    );
    const total = waiting.new + waiting.changed;
    if (total > 0) {
      await submissionRepo.insert({
        projectId: project.id,
        host: hostsFor(project.rootUrl, row)[0]?.host ?? "",
        source: "auto",
        urlCount: 0,
        deferredCount: total,
        dailyCap: row.autoDailyCap,
        endpoint: "",
        result: "skipped",
        error: "no_verified_host",
        createdAt: now,
      });
    }
    return { status: "skipped", reason: "no_verified_host" };
  }

  const used = await submissionRepo.sumAutoUrlsSince(
    project.id,
    startOfUtcDay(now),
  );
  const room = Math.max(0, row.autoDailyCap - used);

  const counts = await urlStateRepo.countPending(project.id, since, verified);
  const total = counts.new + counts.changed;
  if (total === 0 || room === 0) {
    return {
      status: "done",
      sent: 0,
      deferred: total,
      dailyCap: row.autoDailyCap,
    };
  }

  const pending = await urlStateRepo.listPending(
    project.id,
    since,
    "new_and_changed",
    room,
    verified,
  );
  const deferred = total - pending.length;

  const result = await dispatchCandidates(
    project,
    row,
    hosts,
    pending.map((entry) => ({
      url: entry.url,
      lastmod: entry.sitemapLastmod,
    })),
    {
      source: "auto",
      requestedBy: null,
      deferredCount: deferred,
      dailyCap: row.autoDailyCap,
    },
    deps,
  );
  return {
    status: "done",
    sent: result.sent,
    deferred,
    dailyCap: row.autoDailyCap,
  };
}

/**
 * Submission rows older than a year. Meant for the daily maintenance task of
 * RANKH-42; until that exists the automatic job calls it.
 */
export async function pruneOldSubmissions(
  _system: SystemContext,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(
    now.getTime() - INDEXNOW_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  return submissionRepo.deleteOlderThan(cutoff);
}
