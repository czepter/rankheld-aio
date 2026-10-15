import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ALERT_MAX_POSITION } from "#server/services/notifications/alert-rules";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import type { SerpResultItem } from "~~/shared/types/serp-rankings";
import { projectDomain } from "./constants";
import { toItems } from "./ranking-shapes";

/**
 * Whether tonight's SERP lost a tracked domain that last run ranked inside the
 * alert range.
 *
 * Since Google dropped `num=100`, DataForSEO assembles positions 11+ from
 * separate page requests, and a single crawl can miss a result that is still
 * there — the "rank 14 → –" false alarms. Such a miss is not trusted until a
 * second, independent crawl agrees; this decides when that second crawl is
 * worth paying for.
 */
export function hasMissWorthRechecking(input: {
  previousItems: readonly SerpResultItem[] | null;
  currentItems: readonly SerpResultItem[];
  domains: readonly string[];
}): boolean {
  const { previousItems, currentItems, domains } = input;
  if (!previousItems) return false;
  return domains.some((domain) => {
    const previous = ownRankForDomain(previousItems, domain);
    return (
      previous !== null &&
      previous <= ALERT_MAX_POSITION &&
      ownRankForDomain(currentItems, domain) === null
    );
  });
}

/** Loads the previous run and every tracking project's domain for one unit. */
export async function shouldRecheckMiss(
  serpKeywordId: number,
  date: string,
  currentItems: readonly SerpResultItem[],
): Promise<boolean> {
  const [previous, projects] = await Promise.all([
    serpRankingRepo.findLatestBefore(serpKeywordId, date),
    trackedKeywordRepo.listWithProjectBySerpKeywordId(serpKeywordId),
  ]);
  return hasMissWorthRechecking({
    previousItems: previous ? toItems(previous.items) : null,
    currentItems,
    domains: projects
      .filter((p) => p.active)
      .map((p) => projectDomain(p.projectName)),
  });
}
