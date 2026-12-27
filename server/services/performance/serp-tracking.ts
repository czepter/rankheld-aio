import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  buildTrackedKeywordDtos,
  pickLatestTwo,
  type RankingRow,
} from "#server/services/serp/list";
import {
  completeOwnPositions,
  ownPositionDomain,
} from "#server/services/serp/own-positions";
import { loadCoverage } from "#server/services/serp/coverage";
import { isPositionKnown } from "~~/shared/utils/serp-coverage";
import type { StrikingDistanceSerpPositions } from "~~/shared/types/striking-distance";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import {
  groupTrackedMarkets,
  trendOf,
  type TrackedMarket,
} from "./serp-tracking-helpers";

type TrackedProject = { id: number; domain: string };

/**
 * The project's active tracked keywords as markets, with the measured days
 * behind them. The rankings are the rows the listing loads anyway to find the
 * newest two measured days; they are kept so a trend line costs no second
 * read of the (large) SERP rows.
 */
export type TrackedMarkets = {
  markets: TrackedMarket[];
  /** Measured days per tracked keyword cuid, newest first. */
  rankingRows: Map<string, RankingRow[]>;
};

export async function loadTrackedMarkets(
  project: TrackedProject,
): Promise<TrackedMarkets> {
  const rankingRows = new Map<string, RankingRow[]>();

  const built = await buildTrackedKeywordDtos(project.id, project.domain, {
    sinceDate: serpRankingRepo.recentRankingsLowerBound(),
    includeCompetitors: false,
    pick: () => (rows, tracked) => {
      rankingRows.set(tracked.cuid, [...rows]);
      return pickLatestTwo(rows, tracked);
    },
  });

  return {
    markets: groupTrackedMarkets(built.map((entry) => entry.dto)),
    rankingRows,
  };
}

/**
 * Positions of a market since `sinceDate`, oldest first;
 * null on a measured day without a rank. A day whose list ended early without
 * the page is left out (RANKH-115).
 */
export function trendOfMarket(
  market: TrackedMarket,
  loaded: TrackedMarkets,
  sinceDate: string,
): (number | null)[] {
  const rows = market.desktop
    ? loaded.rankingRows.get(market.desktop.id)
    : undefined;
  if (!rows) return [];

  return trendOf(
    rows
      .filter((row) => isPositionKnown(row.own.rank, row.coverage))
      .map((row) => ({
        date: row.date,
        rank: row.own.rank,
      })),
    sinceDate,
  );
}

async function serpPositionsForUnit(
  project: TrackedProject,
  serpKeywordId: number,
  window: { startDate: string; endDate: string },
): Promise<StrikingDistanceSerpPositions> {
  // Own positions of the window straight from the stored table: the history
  // endpoint's competitor and click data is not part of a position series.
  const days = await completeOwnPositions(
    await serpOwnPositionRepo.listRange(
      [serpKeywordId],
      ownPositionDomain(project.domain),
      window.startDate,
      window.endDate,
      project.id,
    ),
    project.domain,
    project.id,
  );
  const { coverage } = await loadCoverage(
    project.id,
    [serpKeywordId],
    window.startDate,
    window.endDate,
  );
  return {
    desktop: days
      .filter((day) => isPositionKnown(day.own.rank, coverage(day)))
      .map((day) => ({ date: day.date, position: day.own.rank })),
  };
}

/**
 * The SERP position of every measured day in the window, desktop only. Null
 * when the project does not track the keyword. The market is
 * required: a keyword tracked in several markets has a line per market, so
 * the caller says which one, or `null` for "whichever is tracked".
 */
export async function serpPositionsOf(
  project: TrackedProject,
  keyword: string,
  window: { startDate: string; endDate: string },
  market: { locationCode: number; languageCode: string } | null,
): Promise<StrikingDistanceSerpPositions> {
  const units = await trackedKeywordRepo.listActiveUnitsByNormalizedKeyword(
    project.id,
    normalizeSerpKeyword(keyword),
  );
  const inMarket = market
    ? units.filter(
        (unit) =>
          unit.locationCode === market.locationCode &&
          unit.languageCode === market.languageCode,
      )
    : units;

  const unit = inMarket.find((candidate) => candidate.device === "desktop");
  if (!unit) return { desktop: null };
  return serpPositionsForUnit(project, unit.serpKeywordId, window);
}

/**
 * Scoped equivalent of `marketsByQuery(loadTrackedMarkets(...))` followed by
 * `serpPositionsOf` for a single query: picks the desktop market with the
 * newest measurement (`fetchedAt` on its latest day in the recent window,
 * breaking ties by `createdAt DESC` first-seen order) without loading the
 * rest of the project's tracked keywords.
 */
export async function preferredSerpPositionsOf(
  project: TrackedProject,
  keyword: string,
  window: { startDate: string; endDate: string },
): Promise<StrikingDistanceSerpPositions> {
  const units = await trackedKeywordRepo.listActiveUnitsByNormalizedKeyword(
    project.id,
    normalizeSerpKeyword(keyword),
  );
  const desktopUnits = units.filter((unit) => unit.device === "desktop");
  if (desktopUnits.length === 0) return { desktop: null };

  let chosen = desktopUnits[0]!;
  if (desktopUnits.length > 1) {
    const summaries = await serpOwnPositionRepo.listSummariesSince(
      desktopUnits.map((unit) => unit.serpKeywordId),
      ownPositionDomain(project.domain),
      serpRankingRepo.recentRankingsLowerBound(),
      project.id,
    );
    const latestByUnit = new Map<number, { date: string; fetchedAt: string }>();
    for (const row of summaries) {
      const known = latestByUnit.get(row.serpKeywordId);
      if (!known || row.date > known.date) {
        latestByUnit.set(row.serpKeywordId, {
          date: row.date,
          fetchedAt: row.fetchedAt.toISOString(),
        });
      }
    }

    let chosenStamp = latestByUnit.get(chosen.serpKeywordId)?.fetchedAt ?? "";
    for (const candidate of desktopUnits.slice(1)) {
      const stamp = latestByUnit.get(candidate.serpKeywordId)?.fetchedAt ?? "";
      if (stamp > chosenStamp) {
        chosen = candidate;
        chosenStamp = stamp;
      }
    }
  }

  return serpPositionsForUnit(project, chosen.serpKeywordId, window);
}
