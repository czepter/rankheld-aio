/**
 * The Lighthouse detail of one page: scores, metrics and the audits it failed,
 * for one device, and the JSON export of those audits.
 */

import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as cwvRunDetailRepo from "#server/repositories/cwv-run-detail.repo";
import * as pageRepo from "#server/repositories/page.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";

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

export type PageLighthouse = {
  device: LighthouseDevice;
  page: { cuid: string; url: string };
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
  failedAudits: FailedAuditGroup[];
  /** The latest run of this device failed after the last success. */
  error: { message: string; at: string } | null;
};

async function findPage(actor: Actor, projectCuid: string, pageCuid: string) {
  const project = await requireOwnedProject(actor, projectCuid);
  const page = await pageRepo.findByProjectAndCuid(project.id, pageCuid);
  if (!page) throw new ServiceError(404, "Page not found");
  return { project, page };
}

export async function getPageLighthouse(
  actor: Actor,
  projectCuid: string,
  pageCuid: string,
  deviceInput: unknown,
): Promise<PageLighthouse> {
  const device = parseDevice(deviceInput);
  const { project, page } = await findPage(actor, projectCuid, pageCuid);

  const [run, failure] = await Promise.all([
    cwvRunRepo.findLatestSuccessful(project.id, page.id, device),
    cwvRunRepo.findLatestFailed(project.id, page.id, device),
  ]);
  const detail = run
    ? await cwvRunDetailRepo.find(project.id, page.id, device)
    : null;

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
    measured: run !== null,
    capturedAt: run?.capturedAt.toISOString() ?? null,
    lighthouseVersion: run?.lighthouseVersion ?? null,
    runDurationMs: run?.runDurationMs ?? null,
    scores: run ? scoresOf(run) : null,
    metrics,
    ratings: metrics ? ratingsOf(metrics) : {},
    inp: { available: false, reason: "lab-only" },
    failedAudits: groupByCategory(detail?.failedAudits ?? []),
    error,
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

export async function exportPageLighthouse(
  actor: Actor,
  projectCuid: string,
  pageCuid: string,
  options: { device: unknown; category?: unknown },
): Promise<{ body: string; fileName: string }> {
  const device = parseDevice(options.device);
  const category = parseCategory(options.category);
  const { project, page } = await findPage(actor, projectCuid, pageCuid);

  const run = await cwvRunRepo.findLatestSuccessful(
    project.id,
    page.id,
    device,
  );
  const detail = run
    ? await cwvRunDetailRepo.find(project.id, page.id, device)
    : null;
  const audits = onlyCategory(detail?.failedAudits ?? [], category);

  let path = "";
  try {
    path = new URL(page.url).pathname;
  } catch {
    // The key then names the page by its id alone.
  }
  const key = ["lighthouse", fileKey(path) || "page", device, category]
    .filter(Boolean)
    .join("-");
  const date = (run?.capturedAt ?? new Date()).toISOString().slice(0, 10);

  return {
    body: JSON.stringify(
      {
        url: page.url,
        device,
        category: category ?? null,
        capturedAt: run?.capturedAt.toISOString() ?? null,
        lighthouseVersion: run?.lighthouseVersion ?? null,
        audits,
      },
      null,
      2,
    ),
    fileName: exportFileName(project.name, key, date, null, "json"),
  };
}
