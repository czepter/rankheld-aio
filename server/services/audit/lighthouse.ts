/**
 * Lighthouse in an audit run (option `lighthouse: "auto"`): which pages are
 * measured, the measurements as they come in, and what the run page and the
 * export show of them.
 *
 * At most 10 pages, each for mobile and desktop, so at most 20 runs.
 */

import { gunzipSync } from "node:zlib";

import * as lighthouseRepo from "#server/repositories/audit-lighthouse-run.repo";
import type {
  AuditLighthouseResult,
  AuditLighthouseRunListed,
} from "#server/repositories/audit-lighthouse-run.repo";
import * as pageRepo from "#server/repositories/audit-page.repo";
import * as runRepo from "#server/repositories/audit-run.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";
import type { Actor } from "#server/services/context";
import {
  groupByCategory,
  metricsOf,
  onlyCategory,
  parseCategory,
  parseDevice,
  ratingsOf,
  scoresOf,
  fileKey,
} from "#server/services/cwv/lighthouse-detail";
import { GOOD_CLS, GOOD_LCP_S, GOOD_TBT_MS } from "#server/services/cwv/report";
import { publishProjectEvent } from "#server/services/events/project-events";
import { componentLogger } from "#server/infra/logger";

import { publishLighthouseProgress, type PublishAuditEvent } from "./events";
import { enqueueLighthouse } from "./queue";
import { clicksSince } from "./results";
import { findRun } from "./runs";

import {
  LIGHTHOUSE_DEVICES,
  type AuditLighthouseSummary,
  type LighthouseDevice,
  type LighthouseRunAverages,
} from "~~/shared/types/lighthouse";
import { MAX_LIGHTHOUSE_PAGES } from "~~/shared/utils/audit-limits";
import { exportFileName } from "~~/shared/utils/table-export";

const log = componentLogger("auditLighthouse");

export type ChosenPage = {
  auditPageId: number;
  url: string;
  reason: "start" | "pattern";
  pattern: string | null;
};

/**
 * The pages of a run to measure: the start page first, then the page that
 * stands for each URL pattern, the patterns with the most crawled pages
 * first.
 */
export async function chooseLighthousePages(
  run: Pick<AuditRunRow, "id" | "projectId">,
  now: Date = new Date(),
): Promise<ChosenPage[]> {
  const start = await pageRepo.findLighthouseStart(run.id);
  const patterns = await pageRepo.listLighthousePatterns({
    runId: run.id,
    projectId: run.projectId,
    clicksSince: clicksSince(now),
    exceptId: start?.id ?? null,
    limit: MAX_LIGHTHOUSE_PAGES - (start ? 1 : 0),
  });
  return [
    ...(start
      ? [
          {
            auditPageId: start.id,
            url: start.url,
            reason: "start" as const,
            pattern: null,
          },
        ]
      : []),
    ...patterns.map((page) => ({
      auditPageId: page.id,
      url: page.url,
      reason: "pattern" as const,
      pattern: page.pattern,
    })),
  ];
}

/** What a "good" lab rating needs: LCP, CLS and TBT all within these. */
export const GOOD_LAB_LIMITS: lighthouseRepo.AuditLighthouseGoodLimits = {
  lcp: GOOD_LCP_S,
  cls: GOOD_CLS,
  tbt: GOOD_TBT_MS,
};

export const countMeasurements = (runId: number) =>
  lighthouseRepo.countByRun(runId, GOOD_LAB_LIMITS);

const roundTo = (value: number | null, digits: number) =>
  value === null ? null : Number(value.toFixed(digits));

function averagesOf(
  stats: lighthouseRepo.AuditLighthouseDeviceStats | undefined,
): LighthouseRunAverages | null {
  if (!stats) return null;
  return {
    performance: roundTo(stats.performance, 0),
    accessibility: roundTo(stats.accessibility, 0),
    bestPractices: roundTo(stats.bestPractices, 0),
    seo: roundTo(stats.seo, 0),
    lcp: roundTo(stats.lcp, 2),
    cls: roundTo(stats.cls, 3),
    tbt: roundTo(stats.tbt, 0),
    fcp: roundTo(stats.fcp, 2),
    speedIndex: roundTo(stats.speedIndex, 0),
    ttfb: roundTo(stats.ttfb, 0),
    good: stats.good,
    measured: stats.measured,
  };
}

export function summaryOf(
  counts: lighthouseRepo.AuditLighthouseCounts,
): Required<AuditLighthouseSummary> {
  return {
    pending: counts.pending,
    done: counts.done,
    failed: counts.failed,
    averageScore: {
      mobile: roundTo(counts.averageMobile, 0),
      desktop: roundTo(counts.averageDesktop, 0),
    },
    averages: {
      mobile: averagesOf(counts.byDevice.mobile),
      desktop: averagesOf(counts.byDevice.desktop),
    },
  };
}

/** Writes the counters into the run's summary and tells the open run page. */
async function refreshSummary(
  run: Pick<AuditRunRow, "id" | "projectId" | "cuid">,
  publish: PublishAuditEvent,
): Promise<AuditLighthouseSummary> {
  const summary = summaryOf(await countMeasurements(run.id));
  await runRepo.setSummaryPart(run.id, "lighthouse", summary);
  await publishLighthouseProgress(publish, run, summary);
  return summary;
}

/**
 * Chooses the pages of a run that ended `completed` and queues one job per
 * page and device. Safe to call twice: a measurement that exists is not made
 * again.
 */
export async function planAuditLighthouse(
  run: AuditRunRow,
  publish: PublishAuditEvent = publishProjectEvent,
  /**
   * Whether the Lighthouse service is configured. Without it every
   * measurement would fail, so nothing is planned and the run gets no
   * `summary.lighthouse`.
   */
  available = true,
): Promise<{ chosen: number; queued: number; skipped?: "unavailable" }> {
  if (!available) return { chosen: 0, queued: 0, skipped: "unavailable" };
  const chosen = await chooseLighthousePages(run);
  const inserted = await lighthouseRepo.insertPending(
    chosen.flatMap((page) =>
      LIGHTHOUSE_DEVICES.map((device) => ({
        runId: run.id,
        auditPageId: page.auditPageId,
        url: page.url,
        device,
        reason: page.reason,
        pattern: page.pattern,
      })),
    ),
  );
  await refreshSummary(run, publish);

  let queued = 0;
  for (const row of inserted) {
    try {
      await enqueueLighthouse(row.id, run.id, run.projectId);
      queued += 1;
    } catch (error) {
      log.error({ err: error, rowId: row.id }, "could not queue a measurement");
      await lighthouseRepo.markFailed(row.id, {
        errorMessage: "QUEUE_UNAVAILABLE",
        runDurationMs: 0,
      });
    }
  }
  if (queued < inserted.length) await refreshSummary(run, publish);
  return { chosen: chosen.length, queued };
}

/**
 * A measurement is settled within an hour or two of its run; one still pending
 * after this long has lost its job (a crash between inserting the row and
 * queuing it, or a queue that was flushed).
 */
export const LIGHTHOUSE_PENDING_MAX_AGE_HOURS = 6;

/**
 * Fails the measurements that are pending for too long and updates their
 * runs. Returns how many measurements it failed.
 */
export async function sweepStaleLighthouse(
  now: Date = new Date(),
  publish: PublishAuditEvent = publishProjectEvent,
): Promise<number> {
  const before = new Date(
    now.getTime() - LIGHTHOUSE_PENDING_MAX_AGE_HOURS * 3_600_000,
  );
  const failedRunIds = await lighthouseRepo.failStalePending(
    before,
    "STALE_PENDING",
  );
  for (const runId of new Set(failedRunIds)) {
    const run = await runRepo.findById(runId);
    if (run) await refreshSummary(run, publish);
  }
  return failedRunIds.length;
}

/* ── The Lighthouse job ─────────────────────────────────────────────────── */

export async function findMeasurement(id: number) {
  const row = await lighthouseRepo.findById(id);
  if (!row) return null;
  return { row, run: await runRepo.findById(row.runId) };
}

export async function recordMeasurement(
  rowId: number,
  runId: number,
  result: AuditLighthouseResult,
  publish: PublishAuditEvent = publishProjectEvent,
): Promise<void> {
  await lighthouseRepo.markDone(rowId, result);
  const run = await runRepo.findById(runId);
  if (run) await refreshSummary(run, publish);
}

export async function recordFailedMeasurement(
  rowId: number,
  runId: number,
  failure: { errorMessage: string; runDurationMs: number },
  publish: PublishAuditEvent = publishProjectEvent,
): Promise<void> {
  await lighthouseRepo.markFailed(rowId, failure);
  const run = await runRepo.findById(runId);
  if (run) await refreshSummary(run, publish);
}

/* ── What the run page shows ────────────────────────────────────────────── */

function viewOfMeasurement(row: AuditLighthouseRunListed) {
  const measured = row.status === "done";
  return {
    id: row.cuid,
    status: row.status,
    measuredAt: row.measuredAt?.toISOString() ?? null,
    lighthouseVersion: row.lighthouseVersion,
    runDurationMs: row.runDurationMs,
    errorMessage: row.errorMessage,
    hasPayload: row.hasPayload,
    scores: measured ? scoresOf(row) : null,
    metrics: measured ? metricsOf(row) : null,
    ratings: measured ? ratingsOf(metricsOf(row)) : {},
    // `null`: measured, but the audits were not stored. Not the same as none.
    failedAudits: !measured
      ? []
      : row.failedAudits
        ? groupByCategory(row.failedAudits)
        : null,
  };
}

export type AuditLighthouseView = Awaited<
  ReturnType<typeof getAuditLighthouse>
>;

export async function getAuditLighthouse(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
) {
  const { run } = await findRun(actor, projectCuid, runCuid, "project.read");
  const rows = await lighthouseRepo.listByRun(run.id);

  const pages = new Map<
    number,
    {
      auditPageId: number;
      url: string;
      reason: "start" | "pattern";
      pattern: string | null;
      mobile: ReturnType<typeof viewOfMeasurement> | null;
      desktop: ReturnType<typeof viewOfMeasurement> | null;
    }
  >();
  for (const row of rows) {
    const page = pages.get(row.auditPageId) ?? {
      auditPageId: row.auditPageId,
      url: row.url,
      reason: row.reason,
      pattern: row.pattern,
      mobile: null,
      desktop: null,
    };
    page[row.device] = viewOfMeasurement(row);
    pages.set(row.auditPageId, page);
  }

  const summary = summaryOf(await countMeasurements(run.id));
  return {
    enabled: run.options.lighthouse === "auto",
    summary,
    pages: [...pages.values()],
    failures: rows
      .filter((row) => row.status === "failed")
      .map((row) => ({
        url: row.url,
        device: row.device,
        errorMessage: row.errorMessage,
        runDurationMs: row.runDurationMs,
      })),
  };
}

/* ── Export ─────────────────────────────────────────────────────────────── */

export async function exportAuditLighthouse(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
  options: {
    device?: unknown;
    category?: unknown;
    /** One measurement, by its id. */
    measurement?: string;
    /** Each measurement with its whole Lighthouse result. */
    payload?: boolean;
  },
): Promise<{ body: string; fileName: string }> {
  const { project, run } = await findRun(
    actor,
    projectCuid,
    runCuid,
    "project.read",
  );
  const device: LighthouseDevice | undefined =
    options.device === undefined || options.device === ""
      ? undefined
      : parseDevice(options.device);
  const category = parseCategory(options.category);

  // The payloads are the bulk of the rows: read them only when asked for.
  const listed: Array<
    Omit<lighthouseRepo.AuditLighthouseRunListed, "hasPayload"> & {
      payloadGz?: Buffer | null;
    }
  > = options.payload
    ? await lighthouseRepo.listWithPayloads(run.id)
    : await lighthouseRepo.listByRun(run.id);
  const rows = listed.filter(
    (row) =>
      row.status === "done" &&
      (!device || row.device === device) &&
      (!options.measurement || row.cuid === options.measurement),
  );

  const measurements = rows.map((row) => ({
    url: row.url,
    device: row.device,
    reason: row.reason,
    pattern: row.pattern,
    measuredAt: row.measuredAt?.toISOString() ?? null,
    lighthouseVersion: row.lighthouseVersion,
    audits: onlyCategory(row.failedAudits ?? [], category),
    ...(options.payload
      ? {
          lighthouse: row.payloadGz
            ? (JSON.parse(
                gunzipSync(row.payloadGz).toString("utf8"),
              ) as unknown)
            : null,
        }
      : {}),
  }));

  const key = [
    "lighthouse",
    options.payload ? "payload" : null,
    device,
    category,
    options.measurement ? fileKey(options.measurement) : null,
  ]
    .filter(Boolean)
    .join("-");
  return {
    body: JSON.stringify(
      { run: run.cuid, category: category ?? null, measurements },
      null,
      2,
    ),
    fileName: exportFileName(
      project.name,
      key,
      (run.startedAt ?? run.createdAt).toISOString().slice(0, 10),
      null,
      "json",
    ),
  };
}
