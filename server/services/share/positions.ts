/**
 * Current position and change of a set of tracked keywords, as the app's
 * keyword list states them (server/services/serp/list.ts), without the
 * competitors, pages and volumes that list loads alongside.
 */
import * as dataforseoLocationRepo from "#server/repositories/dataforseo-location.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import { RECENT_RANKINGS_LOOKBACK_DAYS } from "#server/repositories/serp-ranking.repo";
import {
  completeOwnPositions,
  ownPositionDomain,
} from "#server/services/serp/own-positions";
import { loadCoverage } from "#server/services/serp/coverage";
import { isPositionKnown } from "~~/shared/utils/serp-coverage";
import {
  rankMovement,
  rankSide,
  type RankMovement,
} from "~~/shared/utils/rank-movement";
import { subtractDaysIso } from "#server/utils/date-window";

import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type { ShareViewContext } from "./context";

export type SharePosition = {
  keyword: string;
  location: string | null;
  device: SerpKeywordDevice;
  position: number | null;
  /** The latest list ended early without the page: unknown, not lost. */
  positionUnknown: boolean;
  checkedDepth: number | null;
  /** Against the last known position before; positive is better. */
  change: number | null;
  /** Against the same day, with leaving or entering the list (RANKH-148). */
  movement: RankMovement | null;
  rankingUrl: string | null;
  lastMeasuredOn: string | null;
};

export async function locationNames(
  codes: readonly number[],
): Promise<Map<number, string>> {
  const rows = await dataforseoLocationRepo.listByCodes([...new Set(codes)]);
  return new Map(rows.map((row) => [row.locationCode, row.locationName]));
}

/** `change` as the app computes it: null when either day is unranked. */
export function positionChange(
  current: number | null,
  previous: number | null,
): number | null {
  return current !== null && previous !== null ? previous - current : null;
}

/**
 * The newest stored measurement of the tracked units, ISO; null when they were
 * never measured. Not bounded by any period: a page may only say "not measured
 * yet" when that is so.
 */
export async function newestMeasurement(
  context: ShareViewContext,
  tracked: readonly { serpKeywordId: number }[],
): Promise<string | null> {
  const fetchedAt = await serpOwnPositionRepo.latestFetchedAt(
    [...new Set(tracked.map((row) => row.serpKeywordId))],
    context.projectId,
  );
  return fetchedAt?.toISOString() ?? null;
}

export async function loadPositions(
  context: ShareViewContext,
  tracked: readonly { keyword: string; serpKeywordId: number }[],
): Promise<SharePosition[]> {
  const unitIds = [...new Set(tracked.map((row) => row.serpKeywordId))];
  if (unitIds.length === 0) return [];
  const domain = ownPositionDomain(context.domain);
  const since = subtractDaysIso(context.to, RECENT_RANKINGS_LOOKBACK_DAYS);
  const [units, days] = await Promise.all([
    serpKeywordRepo.findByIds(unitIds),
    serpOwnPositionRepo
      .listSummariesSince(unitIds, domain, since, context.projectId)
      .then((rows) => completeOwnPositions(rows, domain, context.projectId)),
  ]);
  const { coverage } = await loadCoverage(
    context.projectId,
    unitIds,
    since,
    days.reduce(
      (newest, day) => (day.date > newest ? day.date : newest),
      since,
    ),
  );
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const names = await locationNames(units.map((unit) => unit.locationCode));
  /* Newest first: the first row of a unit is compared with the next known. */
  const daysByUnit = new Map<number, typeof days>();
  for (const day of days) {
    const list = daysByUnit.get(day.serpKeywordId) ?? [];
    list.push(day);
    daysByUnit.set(day.serpKeywordId, list);
  }

  return tracked.map((row) => {
    const unit = unitById.get(row.serpKeywordId);
    const [current, ...earlier] = daysByUnit.get(row.serpKeywordId) ?? [];
    const covered = current ? coverage(current) : null;
    const previous = earlier.find((day) =>
      isPositionKnown(day.own.rank, coverage(day)),
    );
    const position = current?.own.rank ?? null;
    const previousRank = previous?.own.rank ?? null;
    return {
      keyword: row.keyword,
      location: unit ? (names.get(unit.locationCode) ?? null) : null,
      device: unit?.device === "mobile" ? "mobile" : "desktop",
      position,
      positionUnknown: covered !== null && !isPositionKnown(position, covered),
      checkedDepth: covered?.checkedDepth ?? null,
      change: positionChange(position, previousRank),
      movement: rankMovement(
        previous && rankSide(previousRank, coverage(previous)),
        covered && rankSide(position, covered),
      ),
      rankingUrl: current?.own.url ?? null,
      lastMeasuredOn: current?.date ?? null,
    };
  });
}
