/**
 * The Lighthouse detail of one page: scores, metrics and the audits it failed,
 * for one device, and the JSON export of those audits.
 */

import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as cwvRunDetailRepo from "#server/repositories/cwv-run-detail.repo";
import * as pageRepo from "#server/repositories/page.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { resolveCanonicalProjectPageIdentity } from "#server/utils/project-pages";

import {
  LIGHTHOUSE_CATEGORIES,
  LIGHTHOUSE_DEVICES,
  type LighthouseCategory,
  type LighthouseDevice,
  type LighthouseFailedAudit,
  type LighthouseMetrics,
  type LighthouseScores,
} from "~~/shared/types/lighthouse";
import { exportFileName } from "~~/shared/utils/table-export";

import { getClsStatus, getLcpStatus, type CwvStatus } from "./report";

/** The columns a run row of either table carries. */
type MeasuredRow = {
  lcp: number | null;
  cls: number | null;
  tbt: number | null;
  fcp: number | null;
  speedIndex: number | null;
  tti: number | null;
  ttfb: number | null;
  performanceScore: number | null;
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
};

export function scoresOf(row: MeasuredRow): LighthouseScores {
  return {
    performance: row.performanceScore,
    accessibility: row.accessibilityScore,
    bestPractices: row.bestPracticesScore,
    seo: row.seoScore,
  };
}

export function metricsOf(row: MeasuredRow): LighthouseMetrics {
  return {
    lcp: row.lcp,
    cls: row.cls,
    tbt: row.tbt,
    fcp: row.fcp,
    speedIndex: row.speedIndex,
    tti: row.tti,
    ttfb: row.ttfb,
  };
}

/** Rated where a threshold exists (LCP and CLS); null otherwise. */
export function ratingsOf(
  metrics: LighthouseMetrics,
): Partial<Record<keyof LighthouseMetrics, CwvStatus>> {
  return {
    ...(metrics.lcp === null ? {} : { lcp: getLcpStatus(metrics.lcp) }),
    ...(metrics.cls === null ? {} : { cls: getClsStatus(metrics.cls) }),
  };
}

export function parseDevice(value: unknown): LighthouseDevice {
  if ((LIGHTHOUSE_DEVICES as readonly unknown[]).includes(value)) {
    return value as LighthouseDevice;
  }
  throw new ServiceError(400, "LIGHTHOUSE_INVALID_DEVICE");
}

export function parseCategory(value: unknown): LighthouseCategory | undefined {
  if (value === undefined || value === "") return undefined;
  if ((LIGHTHOUSE_CATEGORIES as readonly unknown[]).includes(value)) {
    return value as LighthouseCategory;
  }
  throw new ServiceError(400, "LIGHTHOUSE_INVALID_CATEGORY");
}

export function onlyCategory(
  audits: LighthouseFailedAudit[],
  category: LighthouseCategory | undefined,
): LighthouseFailedAudit[] {
  return category
    ? audits.filter((audit) => audit.category === category)
    : audits;
}

export type FailedAuditGroup = {
  category: LighthouseCategory;
  audits: LighthouseFailedAudit[];
};

/** By category in their usual order; within one, the largest savings first. */
export function groupByCategory(
  audits: LighthouseFailedAudit[],
): FailedAuditGroup[] {
  return LIGHTHOUSE_CATEGORIES.map((category) => ({
    category,
    audits: audits
      .filter((audit) => audit.category === category)
      .sort(
        (a, b) =>
          (b.savingsMs ?? -1) - (a.savingsMs ?? -1) ||
          (b.savingsBytes ?? -1) - (a.savingsBytes ?? -1) ||
          a.id.localeCompare(b.id),
      ),
  })).filter((group) => group.audits.length > 0);
}

/** How many runs the history of a device lists. */
export const LIGHTHOUSE_HISTORY_LIMIT = 8;

/** One earlier run; a failed one has an error and no numbers. */
export type LighthouseHistoryRun = {
  at: string;
  performanceScore: number | null;
  lcp: number | null;
  errorMessage: string | null;
  runDurationMs: number | null;
};

export type PageLighthouse = {
  device: LighthouseDevice;
  page: { cuid: string; url: string };
  /** The page the runs belong to: the canonical one, which may be another. */
  measuredPage: { cuid: string; url: string };
  /** No successful run for this device yet. */
  measured: boolean;
  capturedAt: string | null;
  lighthouseVersion: string | null;
  runDurationMs: number | null;
  scores: LighthouseScores | null;
  metrics: LighthouseMetrics | null;
  ratings: Partial<Record<keyof LighthouseMetrics, CwvStatus>>;
  /**
   * INP needs field data from real users, which no source here provides. A
   * lab value is never reported as INP; TBT is the lab metric for
   * responsiveness.
   */
  inp: { available: false; reason: "lab-only" };
  /**
   * `null`: the audits of this run are not available (nothing measured, or
   * they could not be stored); an empty list is a run that failed none.
   */
  failedAudits: FailedAuditGroup[] | null;
  /** The latest run of this device failed after the last success. */
  error: { message: string; at: string } | null;
  /** The device's latest runs, newest first. */
  history: LighthouseHistoryRun[];
};

/**
 * The page asked for and the page whose runs describe it: like the page
 * detail, a page whose canonical is another page of the project is measured
 * as that page.
 */
async function findPage(actor: Actor, projectCuid: string, pageCuid: string) {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const rows = await pageRepo.listByProjectId(project.id);
  const page = rows.find((row) => row.cuid === pageCuid);
  if (!page) throw new ServiceError(404, "Page not found");
  const canonical = resolveCanonicalProjectPageIdentity(
    toIdentity(page),
    rows.map(toIdentity),
  );
  const measured = rows.find((row) => row.id === canonical.id) ?? page;
  return { project, page, measured };
}

const toIdentity = (row: {
  id: number;
  cuid: string;
  url: string;
  canonicalUrl: string | null;
  statusCode: number | null;
}) => ({
  id: row.id,
  cuid: row.cuid,
  url: row.url,
  canonicalUrl: row.canonicalUrl,
  statusCode: row.statusCode,
});

/**
 * The audits stored for the latest run of a page and device, or `null` when
 * they are not those of that run (a run whose audits could not be stored
 * leaves the ones of an older run behind).
 */
async function failedAuditsOf(
  projectId: number,
  pageId: number,
  device: LighthouseDevice,
  run: { cuid: string } | null,
): Promise<LighthouseFailedAudit[] | null> {
  if (!run) return null;
  const detail = await cwvRunDetailRepo.find(projectId, pageId, device);
  return detail && detail.runCuid === run.cuid ? detail.failedAudits : null;
}

export async function getPageLighthouse(
  actor: Actor,
  projectCuid: string,
  pageCuid: string,
  deviceInput: unknown,
): Promise<PageLighthouse> {
  const device = parseDevice(deviceInput);
  const { project, page, measured } = await findPage(
    actor,
    projectCuid,
    pageCuid,
  );

  const [run, failure, recent] = await Promise.all([
    cwvRunRepo.findLatestSuccessful(project.id, measured.id, device),
    cwvRunRepo.findLatestFailed(project.id, measured.id, device),
    cwvRunRepo.listRecentForPageDevice(
      project.id,
      measured.id,
      device,
      LIGHTHOUSE_HISTORY_LIMIT,
    ),
  ]);
  const failedAudits = await failedAuditsOf(
    project.id,
    measured.id,
    device,
    run,
  );

  // A failure counts while it is the latest thing that happened.
  const error =
    failure && (!run || failure.capturedAt > run.capturedAt)
      ? {
          message: failure.errorMessage ?? "",
          at: failure.capturedAt.toISOString(),
        }
      : null;

  const metrics = run ? metricsOf(run) : null;
  return {
    device,
    page: { cuid: page.cuid, url: page.url },
    measuredPage: { cuid: measured.cuid, url: measured.url },
    measured: run !== null,
    capturedAt: run?.capturedAt.toISOString() ?? null,
    lighthouseVersion: run?.lighthouseVersion ?? null,
    runDurationMs: run?.runDurationMs ?? null,
    scores: run ? scoresOf(run) : null,
    metrics,
    ratings: metrics ? ratingsOf(metrics) : {},
    inp: { available: false, reason: "lab-only" },
    failedAudits: failedAudits ? groupByCategory(failedAudits) : null,
    error,
    history: recent.map((row) => ({
      at: row.capturedAt.toISOString(),
      performanceScore: row.performanceScore,
      lcp: row.lcp,
      errorMessage: row.errorMessage,
      runDurationMs: row.runDurationMs,
    })),
  };
}

/** A short, safe part of a file name. */
export function fileKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * The failed audits of a page as one JSON file: of one device, or of both,
 * where each audit carries what either device found.
 */
export async function exportPageLighthouse(
  actor: Actor,
  projectCuid: string,
  pageCuid: string,
  options: { device: unknown; category?: unknown },
): Promise<{ body: string; fileName: string }> {
  const devices =
    options.device === "both"
      ? [...LIGHTHOUSE_DEVICES]
      : [parseDevice(options.device)];
  const category = parseCategory(options.category);
  const { project, measured } = await findPage(actor, projectCuid, pageCuid);

  const read = await Promise.all(
    devices.map(async (device) => {
      const run = await cwvRunRepo.findLatestSuccessful(
        project.id,
        measured.id,
        device,
      );
      const audits = await failedAuditsOf(project.id, measured.id, device, run);
      return { device, run, audits };
    }),
  );

  let path = "";
  try {
    path = new URL(measured.url).pathname;
  } catch {
    // The key then names the page by its id alone.
  }
  const key = [
    "lighthouse",
    fileKey(path) || "page",
    options.device === "both" ? null : devices[0],
    category,
  ]
    .filter(Boolean)
    .join("-");
  const newest = read
    .map((entry) => entry.run?.capturedAt)
    .filter((date) => date !== undefined)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const date = (newest ?? new Date()).toISOString().slice(0, 10);
  const measurementOf = (entry: (typeof read)[number]) => ({
    capturedAt: entry.run?.capturedAt.toISOString() ?? null,
    lighthouseVersion: entry.run?.lighthouseVersion ?? null,
    auditsAvailable: entry.audits !== null,
  });
  const auditsOf = (entry: (typeof read)[number]) =>
    onlyCategory(entry.audits ?? [], category);

  const head = { url: measured.url, category: category ?? null };
  let content: object;
  if (options.device === "both") {
    const merged = new Map<string, Record<string, unknown>>();
    for (const entry of read) {
      for (const audit of auditsOf(entry)) {
        const { id, category, title, description, ...found } = audit;
        const row = merged.get(id) ?? {
          id,
          category,
          title,
          description,
          mobile: null,
          desktop: null,
        };
        row[entry.device] = found;
        merged.set(id, row);
      }
    }
    content = {
      ...head,
      devices: Object.fromEntries(
        read.map((entry) => [entry.device, measurementOf(entry)]),
      ),
      audits: [...merged.values()],
    };
  } else {
    const [entry] = read as [(typeof read)[number]];
    content = {
      ...head,
      device: entry.device,
      ...measurementOf(entry),
      audits: auditsOf(entry),
    };
  }

  return {
    body: JSON.stringify(content, null, 2),
    fileName: exportFileName(project.name, key, date, null, "json"),
  };
}
