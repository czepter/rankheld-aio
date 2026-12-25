import type {
  SummaryKeywordRow,
  SummarySerp,
} from "#server/emails/templates/rankingSummary";
import { subtractDaysIso } from "#server/utils/date-window";
import {
  byLargestMovement,
  movedUp,
  movementPlaces,
  rankMovement,
  type RankMovement,
} from "#shared/utils/rank-movement";

// No repository imports here on purpose — see ./alert-rules.ts for why.

/** Rows per table. Five is what the rankings dashboard's trend cards show. */
export const ROWS_PER_TABLE = 5;

/**
 * Below this, a week counts as quiet: no keyword moved further and none
 * crossed the top 10. The quiet week still gets a mail — with the top
 * rankings and the Search Console block, which is what makes it worth
 * opening.
 */
export const QUIET_WEEK_THRESHOLD = 3;

export type ReportWindow = { startDate: string; endDate: string };

/**
 * One unit's closing rank in the reported week and the week before.
 *
 * A measurement is the stored result of a unit for one day. A unit measured
 * weekly or monthly has weeks without any measurement; `position` is then
 * null although nothing was observed, which is why the two flags exist: a
 * week without a measurement is "unknown", not "unranked".
 */
export type KeywordWeek = SummaryKeywordRow & {
  /** The unit was measured in the reported week. */
  measuredCurrent: boolean;
  /** The unit was measured in the week before. */
  measuredPrevious: boolean;
  /**
   * `position` holds for the reported week although it may be carried from an
   * earlier measurement. Without it, `measuredCurrent` says so.
   */
  standsCurrent?: boolean;
  /** How deep the reported week's closing list was checked; null when not recorded. */
  depth?: number | null;
  /** How deep the previous week's closing list was checked. */
  previousDepth?: number | null;
};

/** Both weeks were measured, so a difference between them is a real move. */
const comparable = (k: KeywordWeek) => k.measuredCurrent && k.measuredPrevious;

/**
 * The rank the unit stands at after the reported week: that week's
 * measurement or carried result, or the week before's without either.
 */
const standing = (k: KeywordWeek) =>
  (k.standsCurrent ?? k.measuredCurrent) ? k.position : k.previousPosition;

/**
 * The Monday-to-Sunday week that ended before `today`.
 *
 * `today` is the job's own UTC day, so a Monday run reports the week just
 * finished and a re-run on Tuesday reports the same one — the dedupe key is
 * built from `startDate`, so a delayed run mails the intended week rather
 * than a week shifted by however late the worker came up.
 */
export function lastCompleteWeek(today: string): ReportWindow {
  const date = new Date(`${today}T00:00:00Z`);
  // getUTCDay: 0 = Sunday. Days back to the Monday of the current week.
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  const endDate = subtractDaysIso(today, sinceMonday + 1);
  return { startDate: subtractDaysIso(endDate, 6), endDate };
}

export const previousWindow = (window: ReportWindow): ReportWindow => ({
  startDate: subtractDaysIso(window.startDate, 7),
  endDate: subtractDaysIso(window.endDate, 7),
});

/** ISO week number, for the mail's eyebrow line. */
export function isoWeekNumber(iso: string): number {
  const date = new Date(`${iso}T00:00:00Z`);
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const firstDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDay + 3);
  return (
    1 +
    Math.round(
      (date.getTime() - firstThursday.getTime()) / (7 * 24 * 60 * 60 * 1000),
    )
  );
}

/**
 * The week's movement by the app's rule (RANKH-148): only between two measured
 * weeks, and leaving or entering the list counts. Both closing days are
 * complete (`loadSummaryWeeks` keeps no other), so both places are known.
 */
const movementOf = (k: KeywordWeek): RankMovement | null =>
  comparable(k)
    ? rankMovement(
        {
          rank: k.previousPosition,
          known: true,
          depth: k.previousDepth ?? null,
        },
        { rank: k.position, known: true, depth: k.depth ?? null },
      )
    : null;

const toRow = (k: KeywordWeek): SummaryKeywordRow => ({
  keyword: k.keyword,
  position: k.position,
  previousPosition: k.previousPosition,
  change: comparable(k) ? k.change : null,
  movement: movementOf(k),
  searchVolume: k.searchVolume,
});

/**
 * A top-rankings row: carries the standing forward when the week has no
 * measurement. It keeps its plain change; only a keyword that entered or left
 * the list keeps its movement, so it can say "30+ → 4" (RANKH-149).
 */
const toStandingRow = (k: KeywordWeek): SummaryKeywordRow => {
  const row = toRow(k);
  return {
    ...row,
    position: standing(k),
    movement: row.movement?.kind === "moved" ? null : row.movement,
  };
};

/**
 * Best current position first, unranked last — the same order the SERP
 * overview's "Top" tab uses (`pickTrendRows` in
 * app/pages/project/[project]/serp-tracking/index.vue). Copied so
 * the mail and the page cannot disagree about what "top" means. "Current"
 * is the standing: a unit not measured this week keeps last week's rank.
 */
export function pickTopRankings(rows: readonly KeywordWeek[]): KeywordWeek[] {
  return [...rows]
    .sort((a, b) => {
      const pa = standing(a);
      const pb = standing(b);
      if (pa === null && pb === null) return 0;
      if (pa === null) return 1;
      if (pb === null) return -1;
      return pa - pb;
    })
    .slice(0, ROWS_PER_TABLE);
}

/**
 * Movement (change, winners, losers, threshold crossings, top-10 delta,
 * quiet) counts only units measured in both weeks: a week without a
 * measurement says nothing about a move. Stock values (top 10, top rankings)
 * use the standing, so a weekly unit does not drop out of the top 10 in the
 * week it happens not to be measured.
 *
 * A week without a complete day (`complete`) has nothing to compare, and the
 * reported one without it has no standing either: an older position would look
 * like a measurement (RANKH-138).
 */
export function summarizeWeek(
  rows: readonly KeywordWeek[],
  complete: { current: boolean; previous: boolean } = {
    current: true,
    previous: true,
  },
): SummarySerp {
  const comparableWeeks = complete.current && complete.previous;
  const standingRows = complete.current ? rows : [];
  const both = rows.filter(comparable);
  const moved = both.flatMap((row) => {
    const movement = movementOf(row);
    return movement ? [{ row, movement }] : [];
  });
  /** The biggest movements in one direction, as the app lists them. */
  const movers = (up: boolean) =>
    moved
      .filter((entry) => movedUp(entry.movement) === up)
      .sort((a, b) => byLargestMovement(a.movement, b.movement))
      .slice(0, ROWS_PER_TABLE)
      .map((entry) => toRow(entry.row));
  const inTop = (v: number | null, limit: number) => v !== null && v <= limit;

  const enteredTop10 = both.filter(
    (r) => !inTop(r.previousPosition, 10) && inTop(r.position, 10),
  ).length;
  const leftTop10 = both.filter(
    (r) => inTop(r.previousPosition, 10) && !inTop(r.position, 10),
  ).length;
  const enteredTop3 = both.filter(
    (r) => !inTop(r.previousPosition, 3) && inTop(r.position, 3),
  ).length;

  const biggestMove = moved.reduce(
    (max, entry) => Math.max(max, Math.abs(movementPlaces(entry.movement))),
    0,
  );

  return {
    asOf: null,
    comparable: comparableWeeks,
    trackedCount: rows.length,
    visibility: null,
    visibilityDelta: null,
    avgPosition: null,
    avgPositionDelta: null,
    top10: complete.current
      ? rows.filter((r) => inTop(standing(r), 10)).length
      : null,
    top10Delta: comparableWeeks
      ? both.filter((r) => inTop(r.position, 10)).length -
        both.filter((r) => inTop(r.previousPosition, 10)).length
      : null,
    topRankings: pickTopRankings(standingRows).map(toStandingRow),
    winners: movers(true),
    losers: movers(false),
    enteredTop10,
    enteredTop3,
    leftTop10,
    quiet:
      comparableWeeks &&
      biggestMove <= QUIET_WEEK_THRESHOLD &&
      enteredTop10 === 0 &&
      leftTop10 === 0,
    quietThreshold: QUIET_WEEK_THRESHOLD,
  };
}
