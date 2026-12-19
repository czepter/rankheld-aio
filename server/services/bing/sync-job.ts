import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";
import * as bingCrawlDailyRepo from "#server/repositories/bing-crawl-daily.repo";
import * as bingCrawlIssueRepo from "#server/repositories/bing-crawl-issue.repo";
import * as bingLinkCountRepo from "#server/repositories/bing-link-count.repo";
import * as bingPageWeeklyRepo from "#server/repositories/bing-page-weekly.repo";
import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import * as bingSyncRunRepo from "#server/repositories/bing-sync-run.repo";
import * as bingTrafficDailyRepo from "#server/repositories/bing-traffic-daily.repo";
import * as bingUrlSubmissionRepo from "#server/repositories/bing-url-submission.repo";
import { componentLogger } from "#server/infra/logger";
import { markBingConnectionReauthRequired } from "#server/services/bing/auth-expired-notification";
import {
  BingClientError,
  isBingReauthError,
} from "#server/services/bing/errors";
import {
  BING_CRAWL_ISSUES_MAX_PER_DAY,
  BING_LINKCOUNT_MAX_PAGES,
  BING_SUBMISSION_LOG_RETENTION_DAYS,
  BING_SYNC_RUN_RETENTION_DAYS,
} from "#server/services/bing/limits";
import {
  mapCrawlRows,
  mapIssueRows,
  mapLinkRows,
  mapPageRows,
  mapQueryRows,
  mapTrafficRows,
} from "#server/services/bing/parse";
import { gateOfBingSite } from "#server/services/bing/status";
import {
  createBingTransportForConnection,
  refreshAccessToken,
} from "#server/services/bing/token";
import {
  collectLinkCounts,
  createBingTransport,
} from "#server/services/bing/transport";
import type { BingTransport } from "#server/services/bing/types";
import {
  createBingSyncEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";

const log = componentLogger("bingSync");

type BingSyncDataset = bingSyncRunRepo.BingSyncRunRow["dataset"];
type BingSyncTrigger = bingSyncRunRepo.BingSyncRunRow["trigger"];

export type BingSyncKind = "scheduled" | "connect" | "manual";

export type BingDatasetResult = {
  status: "ok" | "failed";
  rows: number;
  skipped: number;
  /** A code such as `AUTH_ERROR`; never text from Bing. */
  errorCode: string | null;
};

export type BingSyncResult = {
  status: "ok" | "partial" | "failed";
  datasets: Partial<Record<BingSyncDataset, BingDatasetResult>>;
  rowsWritten: number;
};

export type BingSyncOutcome =
  | { status: "completed"; result: BingSyncResult }
  | {
      status: "skipped";
      reason: "site_missing" | "disconnected" | "reauth_required";
    };

export type BingSyncDeps = {
  /** Replaces the transport (and every token step), for tests. */
  transport?: BingTransport;
  now?: Date;
  bullJobId?: string;
};

type DatasetContext = {
  transport: BingTransport;
  siteId: number;
  siteUrl: string;
  capturedOn: string;
};

type DatasetOutput = { written: number; skipped: number };

const DATASET_ORDER: BingSyncDataset[] = [
  "traffic",
  "queries",
  "pages",
  "crawl",
  "issues",
  "links",
];

const DATASET_RUNNERS: Record<
  BingSyncDataset,
  (ctx: DatasetContext) => Promise<DatasetOutput>
> = {
  async traffic({ transport, siteId, siteUrl }) {
    const { rows, skipped } = mapTrafficRows(
      await transport.getRankAndTrafficStats(siteUrl),
    );
    await bingTrafficDailyRepo.upsertRows(
      rows.map((row) => ({ ...row, projectBingSiteId: siteId })),
    );
    return { written: rows.length, skipped };
  },
  async queries({ transport, siteId, siteUrl }) {
    const { rows, skipped } = mapQueryRows(
      await transport.getQueryStats(siteUrl),
    );
    await bingQueryWeeklyRepo.upsertRows(
      rows.map((row) => ({ ...row, projectBingSiteId: siteId })),
    );
    return { written: rows.length, skipped };
  },
  async pages({ transport, siteId, siteUrl }) {
    const { rows, skipped } = mapPageRows(
      await transport.getPageStats(siteUrl),
    );
    await bingPageWeeklyRepo.upsertRows(
      rows.map((row) => ({ ...row, projectBingSiteId: siteId })),
    );
    try {
      await bingPageWeeklyRepo.linkPageIds(siteId);
    } catch (error) {
      // Rows without a page link still display; the next run tries again.
      log.warn({ err: error, siteId }, "could not link Bing pages to pages");
    }
    return { written: rows.length, skipped };
  },
  async crawl({ transport, siteId, siteUrl }) {
    const { rows, skipped } = mapCrawlRows(
      await transport.getCrawlStats(siteUrl),
    );
    await bingCrawlDailyRepo.upsertRows(
      rows.map((row) => ({ ...row, projectBingSiteId: siteId })),
    );
    return { written: rows.length, skipped };
  },
  async issues({ transport, siteId, siteUrl, capturedOn }) {
    const { rows, skipped } = mapIssueRows(
      await transport.getCrawlIssues(siteUrl),
      capturedOn,
      BING_CRAWL_ISSUES_MAX_PER_DAY,
    );
    await bingCrawlIssueRepo.replaceSnapshot(
      siteId,
      capturedOn,
      rows.map(({ url, httpCode, issuesFlags, inLinks }) => ({
        url,
        httpCode,
        issuesFlags,
        inLinks,
      })),
    );
    return { written: rows.length, skipped };
  },
  async links({ transport, siteId, siteUrl, capturedOn }) {
    const { pages, truncated } = await collectLinkCounts(
      transport,
      siteUrl,
      BING_LINKCOUNT_MAX_PAGES,
    );
    const { rows, skipped } = mapLinkRows(pages, capturedOn);
    await bingLinkCountRepo.replaceSnapshot(
      siteId,
      capturedOn,
      rows.map(({ pageUrl, linkCount }) => ({ pageUrl, linkCount })),
    );
    try {
      await bingLinkCountRepo.linkPageIds(siteId, capturedOn);
    } catch (error) {
      log.warn({ err: error, siteId }, "could not link Bing link counts");
    }
    return { written: rows.length, skipped: skipped + (truncated ? 1 : 0) };
  },
};

function runTrigger(kind: BingSyncKind): BingSyncTrigger {
  return kind === "scheduled" ? "schedule" : kind;
}

function errorCodeOf(error: unknown): string {
  return error instanceof BingClientError ? error.code : "UNKNOWN";
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function daysBefore(date: Date, days: number): Date {
  return new Date(date.getTime() - days * 86_400_000);
}

/**
 * One Bing sync for a site. The API has no date window: every dataset fetch
 * returns all that Bing holds, so the first run and the nightly run are the
 * same and every write is an upsert on a unique key (a re-run is harmless).
 *
 * Datasets run one after another, each in its own try/catch and its own
 * `bing_sync_runs` row, so one failing dataset leaves the others. Two errors
 * end the run and are thrown on once the books are closed: an expired grant
 * (the worker mails the owner) and a rate limit (BullMQ backs off).
 */
export async function runBingSyncJob(
  kind: BingSyncKind,
  args: { projectId: number; siteId: number },
  deps: BingSyncDeps = {},
): Promise<BingSyncOutcome> {
  const now = deps.now ?? new Date();
  const row = await bingSiteRepo.findByIdWithConnection(args.siteId);
  if (!row || row.site.projectId !== args.projectId) {
    return { status: "skipped", reason: "site_missing" };
  }
  const gate = gateOfBingSite(row);
  if (gate === "missing") return { status: "skipped", reason: "disconnected" };
  if (gate === "reauth") {
    return { status: "skipped", reason: "reauth_required" };
  }
  const { site } = row;
  const connection = row.connection!;

  await bingSiteRepo.setSyncStatus(site.id, { status: "running" });

  let transport: BingTransport | null = deps.transport ?? null;
  // A token that expired mid-run is refreshed once; only a failure after a
  // fresh token counts as an expired grant.
  async function freshTransport(refresh: boolean): Promise<BingTransport> {
    if (deps.transport) return deps.transport;
    const current = await bingConnectionRepo.findById(connection.id);
    if (!current) throw new BingClientError("AUTH_ERROR", "token");
    if (!refresh) return createBingTransportForConnection(current);
    return createBingTransport({
      accessToken: await refreshAccessToken(current, { force: true }),
      connectionId: connection.id,
    });
  }

  const results: BingSyncResult["datasets"] = {};
  let fatal: unknown = null;

  try {
    transport ??= await freshTransport(false);
  } catch (error) {
    fatal = error;
  }

  for (const dataset of DATASET_ORDER) {
    if (fatal || !transport) break;
    const run = await bingSyncRunRepo.insertRun({
      projectBingSiteId: site.id,
      dataset,
      trigger: runTrigger(kind),
      bullJobId: deps.bullJobId ?? null,
    });
    try {
      const context = (): DatasetContext => ({
        transport: transport!,
        siteId: site.id,
        siteUrl: site.siteUrl,
        capturedOn: isoDay(now),
      });
      let output: DatasetOutput;
      try {
        output = await DATASET_RUNNERS[dataset](context());
      } catch (error) {
        if (!isBingReauthError(error)) throw error;
        transport = await freshTransport(true);
        output = await DATASET_RUNNERS[dataset](context());
      }
      results[dataset] = {
        status: "ok",
        rows: output.written,
        skipped: output.skipped,
        errorCode: null,
      };
      await bingSyncRunRepo.finishRun(run.id, {
        status: "ok",
        rowsWritten: output.written,
        rowsSkipped: output.skipped,
      });
    } catch (error) {
      const code = errorCodeOf(error);
      log.error(
        { err: error, siteId: site.id, dataset, code },
        "bing dataset failed",
      );
      results[dataset] = {
        status: "failed",
        rows: 0,
        skipped: 0,
        errorCode: code,
      };
      await bingSyncRunRepo.finishRun(run.id, {
        status: "failed",
        errorCode: code,
      });
      if (isBingReauthError(error) || code === "RATE_LIMIT") {
        fatal = error;
      }
    }
  }

  const entries = Object.values(results);
  const okCount = entries.filter((entry) => entry.status === "ok").length;
  const failedEntries = entries.filter((entry) => entry.status === "failed");
  const rowsWritten = entries.reduce((sum, entry) => sum + entry.rows, 0);
  const status: BingSyncResult["status"] =
    okCount === 0 ? "failed" : failedEntries.length > 0 ? "partial" : "ok";

  if (isBingReauthError(fatal)) {
    await markBingConnectionReauthRequired(connection.id).catch((error) =>
      log.error({ err: error }, "could not flag the Bing connection"),
    );
    await bingSiteRepo.setSyncStatus(site.id, {
      status: "auth_expired",
      error: "AUTH_ERROR",
    });
    throw fatal;
  }

  const firstError =
    failedEntries[0]?.errorCode ?? (fatal ? errorCodeOf(fatal) : null);
  await bingSiteRepo.setSyncStatus(site.id, {
    status,
    error: firstError,
    ...(okCount > 0 ? { at: now } : {}),
  });

  await publishProjectEvent(
    args.projectId,
    createBingSyncEvent(okCount > 0 ? "complete" : "failed", {
      kind,
      siteId: site.id,
      datasets: Object.fromEntries(
        Object.entries(results).map(([name, entry]) => [
          name,
          { status: entry.status, rows: entry.rows },
        ]),
      ),
    }),
  );

  if (kind === "scheduled") await pruneHistory(now);

  if (fatal) throw fatal;
  return {
    status: "completed",
    result: { status, datasets: results, rowsWritten },
  };
}

async function pruneHistory(now: Date): Promise<void> {
  try {
    await bingSyncRunRepo.pruneOlderThan(
      daysBefore(now, BING_SYNC_RUN_RETENTION_DAYS),
    );
    await bingUrlSubmissionRepo.pruneOlderThan(
      daysBefore(now, BING_SUBMISSION_LOG_RETENTION_DAYS),
    );
  } catch (error) {
    log.warn({ err: error }, "could not prune old Bing sync history");
  }
}
