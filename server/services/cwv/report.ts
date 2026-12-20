import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  GOOD_CLS,
  GOOD_LCP_S,
  GOOD_TBT_MS,
  OK_CLS,
  OK_LCP_S,
  OK_TBT_MS,
} from "~~/shared/utils/cwv-limits";

import type { Actor } from "#server/services/context";

/**
 * Service layer for server/api/projects/[cuid]/cwv.get.ts (sub-project 5,
 * workers-onto-service-layer). Moved verbatim from that adapter: the
 * per-page "latest run" reduction, LCP/INP/CLS status thresholds and the
 * final url-ascending sort are all unchanged.
 */

export type CwvStatus = "good" | "needs-improvement" | "poor";

/**
 * A metric is `null` when that run carries no measurement for it — Lighthouse
 * has no lab INP audit on most runs, so a partially measured page is normal.
 * Null, never 0: `getLcpStatus(0)` is "good", so the old `row.lcp ?? 0` made
 * every unmeasured page render as a perfect one (this is what put "LCP 0.0s ·
 * Gut · 100 %" on the OnPage board for 155 pages that had never been measured).
 */
export type CwvDataRow = {
  url: string;
  lcp: number | null;
  lcpStatus: CwvStatus | null;
  inp: number | null;
  inpStatus: CwvStatus | null;
  cls: number | null;
  clsStatus: CwvStatus | null;
};

export { GOOD_CLS, GOOD_LCP_S, GOOD_TBT_MS };

export function getLcpStatus(value: number): CwvStatus {
  if (value <= GOOD_LCP_S) return "good";
  if (value <= OK_LCP_S) return "needs-improvement";
  return "poor";
}

export function getInpStatus(value: number): CwvStatus {
  if (value <= 200) return "good";
  if (value <= 500) return "needs-improvement";
  return "poor";
}

export function getTbtStatus(value: number): CwvStatus {
  if (value <= GOOD_TBT_MS) return "good";
  if (value <= OK_TBT_MS) return "needs-improvement";
  return "poor";
}

export function getClsStatus(value: number): CwvStatus {
  if (value <= GOOD_CLS) return "good";
  if (value <= OK_CLS) return "needs-improvement";
  return "poor";
}

export async function getCwvReport(
  actor: Actor,
  projectCuid: string,
): Promise<{ cwvData: CwvDataRow[] }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );

  const runRows = await cwvRunRepo.listByProjectIdOrderedByCapturedAtDesc(
    project.id,
  );
  const projectPages = await pageRepo.listByProjectId(project.id);

  const pageUrlById = new Map<number, string>();
  for (const page of projectPages) {
    pageUrlById.set(page.id, page.url);
  }

  const latestPerPage = new Map<number, (typeof runRows)[number]>();
  for (const row of runRows) {
    if (!latestPerPage.has(row.pageId)) {
      latestPerPage.set(row.pageId, row);
    }
  }

  const cwvData = Array.from(latestPerPage.values())
    // A run with no metric at all is not a measurement of zero — it is a page
    // this project has no reading for, and it must not enter the report's
    // distributions or its p75.
    .filter((row) => row.lcp != null || row.inp != null || row.cls != null)
    .map((row) => ({
      url: pageUrlById.get(row.pageId) ?? "",
      lcp: row.lcp == null ? null : Math.round(row.lcp * 100) / 100,
      lcpStatus: row.lcp == null ? null : getLcpStatus(row.lcp),
      inp: row.inp == null ? null : Math.round(row.inp),
      inpStatus: row.inp == null ? null : getInpStatus(row.inp),
      cls: row.cls == null ? null : Math.round(row.cls * 1000) / 1000,
      clsStatus: row.cls == null ? null : getClsStatus(row.cls),
    }))
    .filter((row) => row.url.length > 0)
    .sort((a, b) => a.url.localeCompare(b.url));

  return { cwvData };
}
