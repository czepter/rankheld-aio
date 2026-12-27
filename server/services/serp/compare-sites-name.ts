import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { findOwnBlockEntry } from "~~/shared/utils/serp-presence";
import { toFeatureItems } from "./ranking-shapes";

/**
 * The name Google writes next to our own site in the similar-sites block, from
 * the newest SERP that has it. That block is the one place where Google names
 * a business together with its website.
 */
export async function latestCompareSitesName(
  projectId: number,
  domain: string,
): Promise<string | null> {
  const tracked =
    await trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId);
  const rows = await serpRankingRepo.listRecentFeatureItemsBySerpKeywordIds(
    [...new Set(tracked.map((t) => t.serpKeywordId))],
    serpRankingRepo.recentRankingsLowerBound(),
    projectId,
  );
  for (const row of rows) {
    const entry = findOwnBlockEntry(toFeatureItems(row.featureItems), domain);
    if (entry?.title) return entry.title;
  }
  return null;
}
