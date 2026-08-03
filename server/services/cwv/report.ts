import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";

import type { Actor } from "#server/services/context";

/**
 * Service layer for server/api/projects/[cuid]/cwv.get.ts (sub-project 5,
 * workers-onto-service-layer). Moved verbatim from that adapter: the
 * per-page "latest run" reduction, LCP/INP/CLS status thresholds and the
 * final url-ascending sort are all unchanged.
 */

export type CwvStatus = "good" | "needs-improvement" | "poor";

export type CwvDataRow = {
  url: string;
  lcp: number;
  lcpStatus: CwvStatus;
  inp: number;
  inpStatus: CwvStatus;
  cls: number;
  clsStatus: CwvStatus;
};

export function getLcpStatus(value: number): CwvStatus {
  if (value <= 2.5) return "good";
  if (value <= 4) return "needs-improvement";
  return "poor";
}

export function getInpStatus(value: number): CwvStatus {
  if (value <= 200) return "good";
  if (value <= 500) return "needs-improvement";
  return "poor";
}

export function getClsStatus(value: number): CwvStatus {
  if (value <= 0.1) return "good";
  if (value <= 0.25) return "needs-improvement";
  return "poor";
}

export async function getCwvReport(
  actor: Actor,
  projectCuid: string,
): Promise<{ cwvData: CwvDataRow[] }> {
  const project = await requireOwnedProject(actor, projectCuid);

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
    .map((row) => {
      const lcp = row.lcp ?? 0;
      const inp = row.inp ?? 0;
      const cls = row.cls ?? 0;

      return {
        url: pageUrlById.get(row.pageId) ?? "",
        lcp: Math.round(lcp * 100) / 100,
        lcpStatus: getLcpStatus(lcp),
        inp: Math.round(inp),
        inpStatus: getInpStatus(inp),
        cls: Math.round(cls * 1000) / 1000,
        clsStatus: getClsStatus(cls),
      };
    })
    .filter((row) => row.url.length > 0)
    .sort((a, b) => a.url.localeCompare(b.url));

  return { cwvData };
}
