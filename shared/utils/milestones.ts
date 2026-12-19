/*
 * The rules of the milestone tracks, free of any data source: ladders, the day
 * a level was first reached, the next level, progress and the window of levels
 * a row shows.
 */
import type {
  MilestoneIssue,
  MilestoneKey,
  MilestoneLevel,
  MilestonePoint,
  MilestoneTrack,
} from "../types/milestones";

export const MILESTONE_LADDERS: Record<MilestoneKey, readonly number[]> = {
  clicks: [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000],
  impressions: [
    1000, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000,
  ],
  top10: [5, 10, 25, 50, 100, 250, 500],
  top1: [1, 3, 5, 10, 25, 50, 100],
  measures: [1, 5, 10, 25, 50, 100],
};

/** The tracks drawn as a step line: they only change on a day of their own. */
export const MILESTONE_STEP_KEYS: readonly MilestoneKey[] = [
  "top10",
  "top1",
  "measures",
];

/** Levels shown in one row of the ladder overview. */
export const MILESTONE_ROW_SIZE = 7;
/** Levels shown after the next one, where the ladder has that many. */
const LEVELS_AHEAD = 4;

/** Days of the sliding sum behind the Search Console tracks. */
export const MILESTONE_SUM_DAYS = 28;

const DAY_MS = 86_400_000;

const dayNumber = (isoDay: string) =>
  Math.round(Date.parse(`${isoDay}T00:00:00Z`) / DAY_MS);
const dayFromNumber = (day: number) =>
  new Date(day * DAY_MS).toISOString().slice(0, 10);

/**
 * One point per day from `start` to `end`. A day without a row takes
 * `missing(previousValue)`, so a caller picks "zero" (a day without clicks) or
 * "keep" (a count that only changes when something happens).
 */
export function fillDays(
  rows: readonly MilestonePoint[],
  start: string,
  end: string,
  missing: (previous: number | null) => number,
): MilestonePoint[] {
  const byDay = new Map(rows.map((row) => [row.date, row.value]));
  const out: MilestonePoint[] = [];
  let previous: number | null = null;
  for (let day = dayNumber(start); day <= dayNumber(end); day += 1) {
    const date = dayFromNumber(day);
    const value: number = byDay.get(date) ?? missing(previous);
    out.push({ date, value });
    previous = value;
  }
  return out;
}

/**
 * Sum of the last `days` days up to each day. A young series sums what exists,
 * so it starts low.
 */
export function slidingSum(
  daily: readonly MilestonePoint[],
  days = MILESTONE_SUM_DAYS,
): MilestonePoint[] {
  let sum = 0;
  return daily.map((point, index) => {
    sum += point.value;
    if (index >= days) sum -= daily[index - days]!.value;
    return { date: point.date, value: sum };
  });
}

/** Running count of the given days, one point per day from `start` to `end`. */
export function runningCount(
  days: readonly string[],
  start: string,
  end: string,
): MilestonePoint[] {
  const perDay = new Map<string, number>();
  for (const day of days) {
    const clamped = day < start ? start : day;
    perDay.set(clamped, (perDay.get(clamped) ?? 0) + 1);
  }
  let total = 0;
  return fillDays(
    [...perDay].map(([date, value]) => ({ date, value })),
    start,
    end,
    () => 0,
  ).map((point) => {
    total += point.value;
    return { date: point.date, value: total };
  });
}

/** The first day each level was reached; a level stays reached for good. */
export function levelsReached(
  ladder: readonly number[],
  series: readonly MilestonePoint[],
): MilestoneLevel[] {
  return ladder.map((value) => ({
    value,
    reachedOn: series.find((point) => point.value >= value)?.date ?? null,
  }));
}

/** The highest value; the first day it was reached. */
export function bestPoint(
  series: readonly MilestonePoint[],
): MilestonePoint | null {
  let best: MilestonePoint | null = null;
  for (const point of series) {
    if (best === null || point.value > best.value) best = point;
  }
  return best ? { ...best } : null;
}

/**
 * A track from its daily series. `null` is a track without a data source,
 * `"pending"` (or an empty series) a source that has delivered nothing yet;
 * `issue` says when that is more than waiting.
 */
export function buildTrack(
  key: MilestoneKey,
  series: readonly MilestonePoint[] | "pending" | null,
  issue: MilestoneIssue | null = null,
): MilestoneTrack {
  const ladder = MILESTONE_LADDERS[key];
  if (series === null || series === "pending" || series.length === 0) {
    return {
      key,
      state: series === null ? "missing" : "pending",
      issue: series === null ? null : issue,
      current: null,
      levels: ladder.map((value) => ({ value, reachedOn: null })),
      best: null,
      series: [],
    };
  }
  return {
    key,
    state: "ready",
    issue: null,
    current: series.at(-1)!.value,
    levels: levelsReached(ladder, series),
    best: bestPoint(series),
    series: [...series],
  };
}

/** Index of the lowest level not reached yet; the ladder's length if none. */
export function nextLevelIndex(levels: readonly MilestoneLevel[]): number {
  const index = levels.findIndex((level) => level.reachedOn === null);
  return index === -1 ? levels.length : index;
}

export const nextLevel = (levels: readonly MilestoneLevel[]) =>
  levels[nextLevelIndex(levels)] ?? null;

/** The last level reached, in ladder order. */
export function lastReached(
  levels: readonly MilestoneLevel[],
): (MilestoneLevel & { reachedOn: string }) | null {
  const index = nextLevelIndex(levels);
  const level = levels[index - 1];
  return level && level.reachedOn !== null
    ? { value: level.value, reachedOn: level.reachedOn }
    : null;
}

/** Whole percent towards the next level, 0 to 100; 100 once all are reached. */
export function progressPercent(
  current: number,
  levels: readonly MilestoneLevel[],
): number {
  const next = nextLevel(levels);
  if (!next) return 100;
  return Math.min(100, Math.max(0, Math.round((current / next.value) * 100)));
}

/** What is missing to the next level; 0 once all are reached. */
export function remainingToNext(
  current: number,
  levels: readonly MilestoneLevel[],
): number {
  const next = nextLevel(levels);
  return next ? Math.max(0, next.value - current) : 0;
}

/**
 * The levels one row shows: at most `size`, ending `LEVELS_AHEAD` levels after
 * the next one where the ladder has them, so earlier ones may scroll out.
 */
export function levelWindow<T>(
  levels: readonly T[],
  nextIndex: number,
  size = MILESTONE_ROW_SIZE,
): { start: number; levels: T[] } {
  const last = levels.length - 1;
  const start = Math.max(
    0,
    Math.min(last, nextIndex + LEVELS_AHEAD) - size + 1,
  );
  return { start, levels: levels.slice(start, start + size) };
}

/** The series cut to its last `days` days. */
export function lastDays(
  series: readonly MilestonePoint[],
  days: number,
): MilestonePoint[] {
  return series.slice(-days);
}
