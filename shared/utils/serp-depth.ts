/**
 * SERP depth per account (RANKH-106): how many organic positions an account's
 * rank checks ask for, and how far down it sees the stored results.
 */

export const SERP_DEPTH_MIN = 10;
export const SERP_DEPTH_MAX = 100;
export const SERP_DEPTH_STEP = 10;

/** The depths an admin may set: 10, 20, … 100. */
export const SERP_DEPTH_CHOICES: readonly number[] = Array.from(
  { length: (SERP_DEPTH_MAX - SERP_DEPTH_MIN) / SERP_DEPTH_STEP + 1 },
  (_, index) => SERP_DEPTH_MIN + index * SERP_DEPTH_STEP,
);

/**
 * The depth a new invitation starts with. The only place this value is
 * defined: the invitation form, the API default and the tests read it here.
 */
export const INVITATION_SERP_DEPTH = 30;

export function isAllowedSerpDepth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= SERP_DEPTH_MIN &&
    value <= SERP_DEPTH_MAX &&
    value % SERP_DEPTH_STEP === 0
  );
}

/** A rank below the viewer's depth is not visible to it: read as not found. */
export function rankWithinDepth(
  rank: number | null | undefined,
  depth: number,
): number | null {
  if (rank === null || rank === undefined) return null;
  return rank > depth ? null : rank;
}

/**
 * A range of positions as far as `depth` reaches (RANKH-134): null when it
 * starts past the depth, otherwise its end capped at it. At depth 30, "21–50"
 * is "21–30" and "51–100" is gone; a range never runs backwards ("21–20").
 */
export function rangeWithinDepth(
  from: number,
  to: number,
  depth: number,
): { from: number; to: number } | null {
  return from > depth ? null : { from, to: Math.min(to, depth) };
}
