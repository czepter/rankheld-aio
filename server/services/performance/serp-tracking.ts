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

  // Own positions of the window straight from the stored table: the history
  // endpoint's competitor and click data is not part of a position series.
  const unit = inMarket.find((candidate) => candidate.device === "desktop");
  if (!unit) return { desktop: null };
  const days = await completeOwnPositions(
    await serpOwnPositionRepo.listRange(
      [unit.serpKeywordId],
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
    [unit.serpKeywordId],
    window.startDate,
    window.endDate,
  );
  return {
    desktop: days
      .filter((day) => isPositionKnown(day.own.rank, coverage(day)))
      .map((day) => ({ date: day.date, position: day.own.rank })),
  };
}
