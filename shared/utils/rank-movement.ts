/**
 * Whether a keyword moved between two measurements, and how (RANKH-148).
 *
 * The one rule behind "Gewinner", "Verlierer" and "Bewegte Keywords" of the
 * SERP overview, the shared overview, the project dashboard and the weekly
 * mail. A keyword that falls out of a complete list has fallen ("4 → 30+"); one
 * that appears in it after a complete list without it has risen ("30+ → 4").
 *
 * Whether a list is complete and how deep it was checked is decided by the
 * list coverage (shared/utils/serp-coverage.ts); this rule only reads it.
 *
 * `change` elsewhere stays the plain difference of two places and is null when
 * either is missing. The places a keyword at least lost or won when it left or
 * entered the list (`movementPlaces`) are an order, never a figure: no screen,
 * mail, export or interface shows them.
 *
 * Pure and framework-free.
 */
import { isPositionKnown, type ListCoverage } from "./serp-coverage";

/** One measurement of a keyword as far as this rule needs it. */
export type RankSide = {
  /** The own place in the list; null when the page is not in it. */
  rank: number | null;
  /** The place is known: found, or the list is complete (`isPositionKnown`). */
  known: boolean;
  /** How deep the list was checked; null when not recorded. */
  depth: number | null;
};

export type RankMovement =
  /** Both measurements have a place: the plain difference counts. */
  | { kind: "moved"; from: number; to: number }
  /** Not in a complete list before, now at `to` within `depth`. */
  | { kind: "entered"; to: number; depth: number }
  /** At `from` within `depth` before, now not in a complete list. */
  | { kind: "left"; from: number; depth: number };

/** A measured day of a stored list, read through its coverage. */
export const rankSide = (
  rank: number | null,
  coverage: ListCoverage,
): RankSide => ({
  rank,
  known: isPositionKnown(rank, coverage),
  depth: coverage.checkedDepth,
});

/**
 * The movement between two measurements; null when there is none or it cannot
 * be told: a first measurement, a list that ended early or failed, no place in
 * either list, or a place only past the depth both lists cover.
 *
 * With two places the plain difference counts, whatever depth each list had.
 * With one missing, only the depth both lists cover is compared: Platz 45 at
 * depth 100 and nothing at depth 30 is no movement, Platz 5 is "5 → 30+".
 */
export function rankMovement(
  previous: RankSide | null | undefined,
  current: RankSide | null | undefined,
): RankMovement | null {
  if (!previous?.known || !current?.known) return null;
  const from = previous.rank;
  const to = current.rank;
  if (from !== null && to !== null) {
    return from === to ? null : { kind: "moved", from, to };
  }
  if (from === null && to === null) return null;
  if (previous.depth === null || current.depth === null) return null;
  const depth = Math.min(previous.depth, current.depth);
  if (depth <= 0) return null;
  if (to === null) {
    return from! <= depth ? { kind: "left", from: from!, depth } : null;
  }
  return to <= depth ? { kind: "entered", to, depth } : null;
}

/**
 * The places gained (positive) or lost (negative). Leaving or entering a list
 * counts to the first place past its depth: at depth 30 "4 → 30+" is at least
 * 27 lost. For ordering only; never shown.
 */
export function movementPlaces(movement: RankMovement): number {
  switch (movement.kind) {
    case "moved":
      return movement.from - movement.to;
    case "entered":
      return movement.depth + 1 - movement.to;
    case "left":
      return -(movement.depth + 1 - movement.from);
  }
}

/**
 * The movement a tracked keyword is counted and listed with: only an active
 * keyword that has been measured. "Bewegte Keywords", "Gewinner" and
 * "Verlierer" all go through here.
 */
export const keywordMovement = (keyword: {
  active: boolean;
  pending: boolean;
  movement: RankMovement | null;
}): RankMovement | null =>
  keyword.active && !keyword.pending ? keyword.movement : null;

/** Rose (positive) or fell (negative). */
export const movedUp = (movement: RankMovement) => movementPlaces(movement) > 0;

/** The largest movement first, either direction; ties keep their order. */
export const byLargestMovement = (a: RankMovement, b: RankMovement) =>
  Math.abs(movementPlaces(b)) - Math.abs(movementPlaces(a));

/** "30+": past the depth a list was checked to. */
export const pastDepth = (depth: number) => `${depth}+`;

/** The two ends of a movement as written: "4" and "30+". */
export function movementEnds(movement: RankMovement): {
  from: string;
  to: string;
} {
  switch (movement.kind) {
    case "moved":
      return { from: String(movement.from), to: String(movement.to) };
    case "entered":
      return { from: pastDepth(movement.depth), to: String(movement.to) };
    case "left":
      return { from: String(movement.from), to: pastDepth(movement.depth) };
  }
}
