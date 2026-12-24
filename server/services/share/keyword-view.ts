import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ServiceError } from "#server/services/errors";
import { loadCoverage } from "#server/services/serp/coverage";
import { matchKeywordCompetitors } from "#server/services/serp/keyword-competitors";
import {
  completeOwnPositions,
  ownPositionDomain,
} from "#server/services/serp/own-positions";
import {
  aggregateRankHistory,
  buildSnapshotFromRanking,
} from "#server/services/serp/ranking-shapes";
import { ownItemForDomain } from "#server/workers/lib/serp/dataforseo";
import { locationNames } from "./positions";

import { isPositionKnown } from "~~/shared/utils/serp-coverage";
import { ownFeatureRanks } from "~~/shared/utils/serp-presence";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";
import type { ShareFeature, ShareKeywordData } from "~~/shared/types/share";
import type { ShareViewContext, ShareViewResult } from "./context";

function features(
  snapshot: SerpSnapshot | null,
  domain: string,
): ShareFeature[] {
  if (!snapshot) return [];
  const ranks = new Map(
    ownFeatureRanks(snapshot.featureItems, snapshot.featureOwnership, domain),
  );
  return snapshot.features.map((flag) => {
    const ownership = snapshot.featureOwnership[flag];
    return {
      flag,
      owned: ownership ? ownership === "owned" : null,
      rank: ranks.get(flag) ?? null,
    };
  });
}

export async function buildKeywordView(
  context: ShareViewContext,
  trackedKeywordId: number,
): Promise<ShareViewResult<ShareKeywordData>> {
  const { projectId, domain } = context;
  const tracked = await trackedKeywordRepo.findByProjectAndId(
    projectId,
    trackedKeywordId,
  );
  const unit =
    tracked && (await serpKeywordRepo.findById(tracked.serpKeywordId));
  if (!tracked || !unit) throw new ServiceError(404, "Keyword not found");

  const ownDomain = ownPositionDomain(domain);
  const [[latest], days, competitors, names] = await Promise.all([
    /* The latest result, whatever the period: "where do we stand". */
    serpRankingRepo.listRecentBySerpKeywordId(unit.id, 1, projectId),
    /* The stored positions, not a top 100 per day of the period. */
    serpOwnPositionRepo
      .listRange([unit.id], ownDomain, context.from, context.to, projectId)
      .then((rows) => completeOwnPositions(rows, ownDomain, projectId)),
    trackedCompetitorRepo.listByProject(projectId),
    locationNames([unit.locationCode]),
  ]);

  /* The latest result may lie outside the period. */
  const dates = [context.from, context.to, latest?.date ?? context.to].sort();
  const { coverage, measurementDepth } = await loadCoverage(
    projectId,
    [unit.id],
    dates[0]!,
    dates.at(-1)!,
  );
  const snapshot = latest ? buildSnapshotFromRanking(latest, domain) : null;
  const items = snapshot?.items ?? [];
  const position = snapshot?.ownRank ?? null;
  const history = days.map((day) => {
    const covered = coverage(day);
    return {
      date: day.date,
      position: day.own.rank,
      unknown: !isPositionKnown(day.own.rank, covered),
      checkedDepth: covered.checkedDepth,
    };
  });
  const covered = latest ? coverage(latest) : null;
  /* Change and best position in the period, as the keyword page states them. */
  const { change, bestPosition } = aggregateRankHistory(
    history
      .filter((day) => !day.unknown)
      .map((day) => ({ date: day.date, rank: day.position })),
  );

  return {
    updatedAt: latest?.fetchedAt.toISOString() ?? null,
    data: {
      keyword: tracked.keyword,
      location: names.get(unit.locationCode) ?? null,
      language: unit.languageCode,
      device: unit.device === "mobile" ? "mobile" : "desktop",
      position,
      positionUnknown: covered !== null && !isPositionKnown(position, covered),
      checkedDepth: covered?.checkedDepth ?? null,
      measurementDepth,
      change,
      bestPosition,
      rankingUrl: ownItemForDomain(items, domain)?.url ?? null,
      lastMeasuredOn: latest?.date ?? null,
      history,
      features: features(snapshot, domain),
      results: items.map((item) => ({
        position: item.rank,
        title: item.title,
        url: item.url,
        domain: item.domain,
        isOwn: ownItemForDomain([item], domain) !== null,
      })),
      /* The label a user typed for a competitor stays behind. */
      competitors: matchKeywordCompetitors(
        competitors,
        items,
        position,
        new Map(),
      )
        .flatMap((competitor) =>
          competitor.rank === null
            ? []
            : [{ domain: competitor.domain, position: competitor.rank }],
        )
        .sort((left, right) => left.position - right.position),
    },
  };
}
