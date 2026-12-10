import type {
  RecommendationEffectSide,
  RecommendationVerdict,
} from "~~/shared/types/recommendations";

import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import { addDaysIso } from "#server/utils/date-window";

import { WINDOW_DAYS } from "./types";

export type EffectWindows = {
  beforeStart: string;
  beforeEnd: string;
  afterStart: string;
  afterEnd: string;
  /** Days of Search Console data after the cutoff, capped at 28. */
  daysMeasured: number;
};

const DAY_MS = 86_400_000;

const daysBetween = (from: string, to: string) =>
  Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() -
      new Date(`${from}T00:00:00Z`).getTime()) /
      DAY_MS,
  );

/**
 * Before: the 28 days ending the day before the cutoff. After: from the
 * cutoff up to 28 days or the newest day with data. `latestDate` is the
 * newest Search Console day.
 */
export function effectWindows(
  cutoff: string,
  latestDate: string,
): EffectWindows {
  const lastAfterDay = addDaysIso(cutoff, WINDOW_DAYS - 1);
  const afterEnd = latestDate < lastAfterDay ? latestDate : lastAfterDay;
  const daysMeasured = Math.max(
    0,
    Math.min(WINDOW_DAYS, daysBetween(cutoff, latestDate) + 1),
  );

  return {
    beforeStart: addDaysIso(cutoff, -WINDOW_DAYS),
    beforeEnd: addDaysIso(cutoff, -1),
    afterStart: cutoff,
    afterEnd,
    daysMeasured,
  };
}

/**
 * `measuring` until 28 days exist. Then `worked` when clicks rose by at least
 * 20 % and 3, or the position improved by at least 1.0; `worse` when clicks
 * fell by at least 20 % and 3; otherwise `none`.
 */
export function verdictFor(input: {
  daysMeasured: number;
  before: RecommendationEffectSide;
  after: RecommendationEffectSide;
}): RecommendationVerdict {
  if (input.daysMeasured < WINDOW_DAYS) return "measuring";

  const { before, after } = input;
  const delta = after.clicks - before.clicks;
  const relative = before.clicks > 0 ? delta / before.clicks : null;
  const improvedPosition =
    before.position !== null &&
    after.position !== null &&
    Math.round((before.position - after.position) * 100) / 100 >= 1;

  if (
    (delta >= 3 && (relative === null || relative >= 0.2)) ||
    improvedPosition
  ) {
    return "worked";
  }
  if (delta <= -3 && relative !== null && relative <= -0.2) return "worse";

  return "none";
}

export type MeasuredEffect = {
  daysMeasured: number;
  before: RecommendationEffectSide;
  after: RecommendationEffectSide;
  verdict: RecommendationVerdict;
};

const roundPosition = (value: number | null) =>
  value === null || value === undefined ? null : Math.round(value * 100) / 100;

/**
 * Measures the effect of every given done card in two statements: clicks and
 * impressions of its page, and the impression-weighted position of its
 * queries, before and after its cutoff.
 */
export async function measureEffects(
  propertyIds: number[],
  latestDate: string,
  cards: ReadonlyArray<{
    id: number;
    pageUrl: string;
    cutoff: string;
    queries: readonly string[];
  }>,
): Promise<Map<number, MeasuredEffect>> {
  const result = new Map<number, MeasuredEffect>();
  if (propertyIds.length === 0 || cards.length === 0) return result;

  const windows = new Map(
    cards.map((card) => [card.id, effectWindows(card.cutoff, latestDate)]),
  );
  const [totals, positions] = await Promise.all([
    gscDailyPageRepo.effectTotals(
      propertyIds,
      cards.map((card) => ({
        id: card.id,
        url: card.pageUrl,
        ...windows.get(card.id)!,
      })),
    ),
    gscDailyQueryRepo.effectPositions(
      propertyIds,
      cards.map((card) => ({
        id: card.id,
        url: card.pageUrl,
        queries: [...card.queries],
        ...windows.get(card.id)!,
      })),
    ),
  ]);
  const totalsById = new Map(totals.map((row) => [row.id, row]));
  const positionsById = new Map(positions.map((row) => [row.id, row]));

  for (const card of cards) {
    const window = windows.get(card.id)!;
    const total = totalsById.get(card.id);
    const position = positionsById.get(card.id);
    const before: RecommendationEffectSide = {
      clicks: total?.beforeClicks ?? 0,
      impressions: total?.beforeImpressions ?? 0,
      position: roundPosition(position?.beforePosition ?? null),
    };
    const after: RecommendationEffectSide = {
      clicks: total?.afterClicks ?? 0,
      impressions: total?.afterImpressions ?? 0,
      position: roundPosition(position?.afterPosition ?? null),
    };

    result.set(card.id, {
      daysMeasured: window.daysMeasured,
      before,
      after,
      verdict: verdictFor({ daysMeasured: window.daysMeasured, before, after }),
    });
  }

  return result;
}
