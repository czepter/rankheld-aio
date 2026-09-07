import type {
  SummaryKeywordRow,
  SummarySerp,
} from "#server/emails/templates/rankingSummary";
import { subtractDaysIso } from "#server/utils/date-window";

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

const toRow = (k: KeywordWeek): SummaryKeywordRow => ({
  keyword: k.keyword,
  position: k.position,
  previousPosition: k.previousPosition,
  change: k.change,
  searchVolume: k.searchVolume,
});

/**
 * Best current position first, unranked last — the same order the rankings
 * dashboard's "Top" tab uses (`pickTrendRows` in
 * app/pages/project/[project]/serp-tracking/rankings/index.vue). Copied so
 * the mail and the page cannot disagree about what "top" means.
 */
export function pickTopRankings(rows: readonly KeywordWeek[]): KeywordWeek[] {
  return [...rows]
    .sort((a, b) => {
      if (a.position === null && b.position === null) return 0;
      if (a.position === null) return 1;
      if (b.position === null) return -1;
      return a.position - b.position;
    })
    .slice(0, ROWS_PER_TABLE);
}

export function summarizeWeek(rows: readonly KeywordWeek[]): SummarySerp {
  const moved = rows.filter((r) => r.change !== null);
  const inTop = (v: number | null, limit: number) => v !== null && v <= limit;

  const enteredTop10 = rows.filter(
    (r) => !inTop(r.previousPosition, 10) && inTop(r.position, 10),
  ).length;
  const leftTop10 = rows.filter(
    (r) => inTop(r.previousPosition, 10) && !inTop(r.position, 10),
  ).length;
  const enteredTop3 = rows.filter(
    (r) => !inTop(r.previousPosition, 3) && inTop(r.position, 3),
  ).length;

  const biggestMove = moved.reduce(
    (max, r) => Math.max(max, Math.abs(r.change ?? 0)),
    0,
  );

  return {
    trackedCount: rows.length,
    visibility: null,
    visibilityDelta: null,
    avgPosition: null,
    avgPositionDelta: null,
    top10: rows.filter((r) => inTop(r.position, 10)).length,
    top10Delta:
      rows.filter((r) => inTop(r.position, 10)).length -
      rows.filter((r) => inTop(r.previousPosition, 10)).length,
    topRankings: pickTopRankings(rows).map(toRow),
    winners: moved
      .filter((r) => (r.change ?? 0) > 0)
      .sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
      .slice(0, ROWS_PER_TABLE)
      .map(toRow),
    losers: moved
      .filter((r) => (r.change ?? 0) < 0)
      .sort((a, b) => (a.change ?? 0) - (b.change ?? 0))
      .slice(0, ROWS_PER_TABLE)
      .map(toRow),
    enteredTop10,
    enteredTop3,
    leftTop10,
    quiet:
      biggestMove <= QUIET_WEEK_THRESHOLD &&
      enteredTop10 === 0 &&
      leftTop10 === 0,
    quietThreshold: QUIET_WEEK_THRESHOLD,
  };
}
