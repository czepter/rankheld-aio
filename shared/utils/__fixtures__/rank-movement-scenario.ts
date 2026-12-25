/**
 * One starting point for every reader of winners and losers (RANKH-148): the
 * SERP overview, "Bewegte Keywords", the shared overview, the project
 * dashboard and the weekly mail. Two days, both complete lists of 30 (the
 * account measures at depth 30); each test of a reader feeds it in and expects
 * the same lists.
 */
import { rankMovement, type RankMovement } from "../rank-movement";

export const SCENARIO_DEPTH = 30;

export type ScenarioKeyword = {
  keyword: string;
  /** Place on the earlier day; null when not in its complete list. */
  before: number | null;
  /** Place on the later day; null when not in its complete list. */
  after: number | null;
};

export const SCENARIO_KEYWORDS: readonly ScenarioKeyword[] = [
  /* The case of the ticket: 4, then gone from the list of 30. */
  { keyword: "zahnarzt jena", before: 4, after: null },
  { keyword: "zahnarzt weimar", before: 5, after: 25 },
  { keyword: "zahnarzt erfurt", before: 29, after: null },
  { keyword: "zahnarzt gera", before: null, after: 4 },
  { keyword: "zahnarzt suhl", before: 12, after: 12 },
  { keyword: "zahnarzt gotha", before: null, after: null },
];

/** The movement of a scenario keyword, both lists complete at depth 30. */
export const scenarioMovement = (entry: ScenarioKeyword): RankMovement | null =>
  rankMovement(
    { rank: entry.before, known: true, depth: SCENARIO_DEPTH },
    { rank: entry.after, known: true, depth: SCENARIO_DEPTH },
  );

/** What every reader lists: largest first, "4 → 30+" counting as 27 places. */
export const SCENARIO_EXPECTED = {
  winners: ["zahnarzt gera"],
  losers: ["zahnarzt jena", "zahnarzt weimar", "zahnarzt erfurt"],
  improved: 1,
  declined: 3,
} as const;
