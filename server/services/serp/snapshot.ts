import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";
import { buildSnapshotFromRanking } from "./ranking-shapes";

/**
 * Relocated from server/utils/serp-keywords.ts (Task 5 of the sub-project 4
 * plan), database calls routed through repositories. Not currently wired to
 * any rewired endpoint (tracked-keywords/[id]/snapshot.get.ts stays on the
 * old module for this task) — moved anyway because it is part of the same
 * extraction and depends only on relocated pure helpers.
 */
export async function getTrackedKeywordSnapshot(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
): Promise<SerpSnapshot | null> {
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return null;

  const recent = await serpRankingRepo.listRecentBySerpKeywordId(
    tracked.serpKeywordId,
    2,
  );
  const [latest, previous] = recent;
  if (!latest) return null;

  return buildSnapshotFromRanking(latest, domain, previous ?? null);
}
