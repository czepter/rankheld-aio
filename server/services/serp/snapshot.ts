import * as projectRepo from "#server/repositories/project.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";
import { listCompetitorsWithSummary } from "./competitors";
import {
  computeSerpMovement,
  matchKeywordCompetitors,
} from "./keyword-competitors";
import { loadCoverage } from "./coverage";
import { buildSnapshotFromRanking } from "./ranking-shapes";

/**
 * Relocated from server/utils/serp-keywords.ts (Task 5 of the sub-project 4
 * plan), database calls routed through repositories. Wired to
 * tracked-keywords/[id]/snapshot.get.ts.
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
    projectId,
  );
  const [latest, previous] = recent;
  if (!latest) return null;

  const [ownProfiles, restoredFromWeb] = await Promise.all([
    projectRepo.findOwnProfileUrlsById(projectId),
    serpMeasurementRepo.findRestoredFromWeb(tracked.serpKeywordId, latest.date),
  ]);

  const base = buildSnapshotFromRanking(latest, domain, previous ?? null, {
    ownProfiles,
    restoredFromWeb,
  });

  // listCompetitorsWithSummary already computes each competitor's
  // project-wide avgPosition from every tracked keyword's latest SERP — reuse
  // it here rather than re-deriving that average from just this one keyword.
  const competitorsWithSummary = await listCompetitorsWithSummary(projectId);
  const avgPositionByDomain = new Map(
    competitorsWithSummary.map((c) => [c.domain, c.avgPosition]),
  );

  const { coverage } = await loadCoverage(
    projectId,
    [tracked.serpKeywordId],
    previous?.date ?? latest.date,
    latest.date,
  );
  const latestCoverage = coverage(latest);
  let comparedDepth: number | null = null;
  if (previous) {
    const depth = Math.min(
      ...[latestCoverage, coverage(previous)].map(
        (covered) => covered.checkedDepth ?? Number.POSITIVE_INFINITY,
      ),
    );
    if (Number.isFinite(depth)) comparedDepth = depth;
  }

  return {
    ...base,
    competitors: matchKeywordCompetitors(
      competitorsWithSummary,
      base.items,
      base.ownRank,
      avgPositionByDomain,
      latestCoverage,
    ),
    movement: computeSerpMovement(
      base.items,
      base.previousItems,
      comparedDepth ?? undefined,
    ),
    comparedDepth,
  };
}
