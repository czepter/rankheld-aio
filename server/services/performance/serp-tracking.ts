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
import type { StrikingDistanceSerpPositions } from "~~/shared/types/striking-distance";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import {
  bestDeviceOf,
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
 * Positions of the better device of a market since `sinceDate`, oldest first;
 * null on a measured day without a rank.
 */
export function trendOfMarket(
  market: TrackedMarket,
  loaded: TrackedMarkets,
  sinceDate: string,
): (number | null)[] {
  const device = bestDeviceOf(market);
  const rows = device ? loaded.rankingRows.get(device.id) : undefined;
  if (!rows) return [];

  return trendOf(
    rows.map((row) => ({
      date: row.date,
      rank: row.own.rank,
    })),
    sinceDate,
  );
}

/**
 * The SERP position of every measured day in the window, per device of the
 * keyword. A device the project does not track is null. The market is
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
  const positionsOf = async (device: "desktop" | "mobile") => {
    const unit = inMarket.find((candidate) => candidate.device === device);
    if (!unit) return null;
    const days = await completeOwnPositions(
      await serpOwnPositionRepo.listRange(
        [unit.serpKeywordId],
        ownPositionDomain(project.domain),
        window.startDate,
        window.endDate,
        project.id,
      ),
      project.domain,
    );
    return days.map((day) => ({ date: day.date, position: day.own.rank }));
  };

  const [desktop, mobile] = await Promise.all([
    positionsOf("desktop"),
    positionsOf("mobile"),
  ]);

  return { desktop, mobile };
}
