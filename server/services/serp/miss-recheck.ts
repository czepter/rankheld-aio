import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ALERT_MAX_POSITION } from "#server/services/notifications/alert-rules";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import type { SerpResultItem } from "~~/shared/types/serp-rankings";
import { isLossConfirmable } from "~~/shared/utils/serp-coverage";
import { projectDomain } from "./constants";
import { coverageOf } from "./coverage";
import { serpDepthOfProject } from "./depth";
import { toItems } from "./ranking-shapes";

/** How many earlier lists are searched for the last known position. */
const EARLIER_LISTS = 5;

/**
 * An earlier run; `complete` = a domain missing from it was really not there:
 * the list reached the measurement depth or its natural end (`fullDepth` of
 * its ListCoverage, not `complete`).
 */
export type EarlierList = {
  items: readonly SerpResultItem[];
  complete: boolean;
};

/**
 * Whether tonight's SERP lost a tracked domain that was inside the alert range
 * the last time its position was known. A list that ended early and does not
 * hold the domain says nothing, so it is looked past.
 *
 * Since Google dropped `num=100`, DataForSEO assembles positions 11+ from
 * separate page requests, and a single crawl can miss a result that is still
 * there — the "rank 14 → –" false alarms. Such a miss is not trusted until a
 * second, independent crawl agrees; this decides when that second crawl is
 * worth paying for.
 */
export function hasMissWorthRechecking(input: {
  /** Newest first. */
  earlier: readonly EarlierList[];
  currentItems: readonly SerpResultItem[];
  domains: readonly string[];
}): boolean {
  const { earlier, currentItems, domains } = input;
  return domains.some((domain) => {
    if (ownRankForDomain(currentItems, domain) !== null) return false;
    for (const list of earlier) {
      const rank = ownRankForDomain(list.items, domain);
      if (isLossConfirmable(rank, { fullDepth: list.complete })) {
        return rank !== null && rank <= ALERT_MAX_POSITION;
      }
    }
    return false;
  });
}

/**
 * Loads the earlier runs and every tracking project's domain for one unit.
 * A position a project does not see is no loss to it (RANKH-106): earlier runs
 * count down to the smaller of the project's depth and the depth of this run,
 * and an earlier list counts when it reached that far (or what it asked for,
 * if less), or its natural end: a list that ended at 30 of 50 does not
 * (RANKH-169).
 */
export async function shouldRecheckMiss(
  serpKeywordId: number,
  date: string,
  currentItems: readonly SerpResultItem[],
  depthRequested: number,
): Promise<boolean> {
  const [rows, projects] = await Promise.all([
    serpRankingRepo.listRecentBefore(serpKeywordId, date, EARLIER_LISTS),
    trackedKeywordRepo.listWithProjectBySerpKeywordId(serpKeywordId),
  ]);
  if (rows.length === 0) return false;

  const measurements = await serpMeasurementRepo.listByUnitsInRange(
    [serpKeywordId],
    rows.at(-1)!.date,
    rows[0]!.date,
  );
  for (const project of projects.filter((p) => p.active)) {
    const depth = Math.min(
      await serpDepthOfProject(project.projectId),
      depthRequested,
    );
    const coverage = coverageOf(measurements, depth);
    const lost = hasMissWorthRechecking({
      earlier: rows.map((row) => ({
        items: toItems(row.items).filter((item) => item.rank <= depth),
        complete: coverage(row).fullDepth,
      })),
      currentItems,
      domains: [projectDomain(project.projectName)],
    });
    if (lost) return true;
  }
  return false;
}
