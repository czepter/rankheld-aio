import type { RankMovement } from "../utils/rank-movement";

export type MoverSource = "gsc" | "serp" | "onpage";

export type MoverRow = {
  key: string;
  source: MoverSource;
  /** Query text, keyword or URL — whatever the row is about. */
  label: string;
  /**
   * Signed movement. gsc/serp follow the app-wide positive-is-better position
   * convention; onpage is the raw LCP seconds delta, so the client flips its
   * colour with `lowerIsBetter`.
   */
  delta: number | null;
  /**
   * serp only: the movement by the shared rule (RANKH-148). A keyword that
   * left or entered the list has `delta` null: no difference is made up, the
   * movement says what happened ("4 → 30+").
   */
  movement?: RankMovement;
  /**
   * serp only: the day of the keyword's newest measurement, the one its
   * movement ends on. The SERP overview reads the same field (RANKH-144).
   */
  measuredOn?: string | null;
  /** Unit label rendered after the delta, e.g. "Plätze" or "s LCP". */
  unit: string;
  /** Where the object stands now, e.g. "Pos. 4". */
  current: string;
  /**
   * The two values the movement lies between, in the unit of the row: an
   * average position (gsc), a rank (serp; null on the side outside the list)
   * or LCP seconds (onpage).
   */
  before: number | null;
  after: number | null;
  /** Detail page relative to the project base, null when there is none. */
  path: string | null;
};
