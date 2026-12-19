/* The five milestone tracks of a project and what the page needs of them. */

export const MILESTONE_KEYS = [
  "clicks",
  "impressions",
  "top10",
  "top1",
  "measures",
] as const;
export type MilestoneKey = (typeof MILESTONE_KEYS)[number];

export type MilestoneLevel = {
  value: number;
  /** First day the daily value was at or above the level; null if not yet. */
  reachedOn: string | null;
};

export type MilestonePoint = { date: string; value: number };

/**
 * `ready`: there is data. `missing`: no source (no property, no tracked
 * keywords). `pending`: a source exists but has delivered nothing yet.
 */
export type MilestoneState = "ready" | "missing" | "pending";

/**
 * Why a `pending` track is not simply waiting: the fetch failed, or
 * measurements are stored but none gave a usable count.
 */
export type MilestoneIssue = "failed" | "incomplete";

export type MilestoneTrack = {
  key: MilestoneKey;
  state: MilestoneState;
  /** Only on a `pending` track; null while it is just waiting. */
  issue: MilestoneIssue | null;
  /** The value on the newest day; null without data. */
  current: number | null;
  levels: MilestoneLevel[];
  /** The highest daily value and the first day it was reached. */
  best: MilestonePoint | null;
  /** One point per day, from the first day with data to the newest. */
  series: MilestonePoint[];
};

export type MilestonesResponse = { tracks: MilestoneTrack[] };
