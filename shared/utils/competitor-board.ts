/**
 * Pure maths behind the competitors board. Kept out of the Vue components and
 * out of the service so the two thresholds that carry all the meaning — what
 * counts as "level" and how an unranked domain is scored — are visible in one
 * place and testable without a database or a DOM.
 */

/** Stand-in position for "not in the top 100", used only inside gap scoring. */
export const UNRANKED_POSITION = 101;

/** Places of difference still shown as level rather than a win or a loss. */
export const CELL_TIE_THRESHOLD = 2;

export type CompetitorCellState = "ahead" | "tie" | "behind" | "absent";

/**
 * Reads a matrix cell from the project's point of view. Unranked is handled
 * explicitly rather than through UNRANKED_POSITION so that a competitor sitting
 * at position 100 still counts as ahead of a project that does not rank at all.
 */
export function classifyCompetitorCell(
  ownPosition: number | null,
  competitorPosition: number | null,
): CompetitorCellState {
  if (ownPosition === null && competitorPosition === null) return "absent";
  if (ownPosition === null) return "behind";
  if (competitorPosition === null) return "ahead";

  const diff = competitorPosition - ownPosition;
  if (diff > CELL_TIE_THRESHOLD) return "ahead";
  if (diff < -CELL_TIE_THRESHOLD) return "behind";
  return "tie";
}

/**
 * How much ground a keyword loses, weighted by search volume. Without the
 * weight a keyword with ten searches a month would top the list purely because
 * the project sits at position 90 there. Unknown volume yields weight 1 rather
 * than excluding the keyword.
 */
export function competitorGapScore(
  ownPosition: number | null,
  competitorPositions: readonly (number | null)[],
  volume: number | null,
): number {
  const own = ownPosition ?? UNRANKED_POSITION;
  const weight = Math.log10((volume ?? 0) + 10);
  const gap = competitorPositions.reduce<number>((sum, position) => {
    const other = position ?? UNRANKED_POSITION;
    return sum + Math.max(0, own - other);
  }, 0);

  return Math.round(gap * weight * 100) / 100;
}

/** The Monday of the ISO week containing `date`, as an ISO date. */
export function weekStartIso(date: string): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  const mondayOffset = (value.getUTCDay() + 6) % 7;
  value.setUTCDate(value.getUTCDate() - mondayOffset);
  return value.toISOString().slice(0, 10);
}

/**
 * The date filter allows up to twelve months, while the rest of the SERP code
 * is built around a 90-day lookback. Past that, series points are bucketed to
 * weeks so the response stays small.
 */
export function shouldDownsampleToWeeks(
  startDate: string,
  endDate: string,
): boolean {
  const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
  const end = new Date(`${endDate}T00:00:00.000Z`).getTime();
  return (end - start) / 86_400_000 > 90;
}

export type LeadChange = "gained" | "lost" | null;

/**
 * A lead change is a strict ahead<->behind flip. A tie on either side is
 * deliberately not a change: it would make every keyword hovering around
 * the threshold "move" every measurement, which is noise, not news.
 */
export function detectLeadChange(
  before: CompetitorCellState,
  after: CompetitorCellState,
): LeadChange {
  if (before === "behind" && after === "ahead") return "gained";
  if (before === "ahead" && after === "behind") return "lost";
  return null;
}
