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

/** `unknown`: a position on a list that ended early (RANKH-115). */
export type CompetitorCellState =
  "ahead" | "tie" | "behind" | "absent" | "unknown";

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

export type HeadToHeadRecord = {
  won: number;
  tied: number;
  lost: number;
  duels: number;
};

/**
 * The board's ranking columns say who is bigger; this says who wins when the
 * two actually meet. A duel is a keyword where BOTH domains rank — a keyword
 * only the competitor holds is a coverage gap, and counting it as a loss here
 * would double-count it against the coverage column and make every record
 * look hopeless.
 */
export function headToHeadRecord(
  ownPositions: readonly (number | null)[],
  competitorPositions: readonly (number | null)[],
): HeadToHeadRecord {
  const record = { won: 0, tied: 0, lost: 0, duels: 0 };

  ownPositions.forEach((own, index) => {
    const other = competitorPositions[index] ?? null;
    if (own === null || other === null) return;

    record.duels += 1;
    const state = classifyCompetitorCell(own, other);
    if (state === "ahead") record.won += 1;
    else if (state === "behind") record.lost += 1;
    else record.tied += 1;
  });

  return record;
}

export type CompetitorCoverageGap = {
  rankedCount: number;
  keywordCount: number;
  /** Monthly search volume of the keywords the project does not rank for. */
  missingVolume: number;
  totalVolume: number;
};

/**
 * Why a project can sit at 44% coverage and still score 0% visibility: the
 * keywords it misses are the ones carrying the volume. Coverage counts
 * keywords, visibility weights them — this pairs the two so the board can say
 * it in one sentence instead of leaving the reader to reconcile the numbers.
 * Unknown volume counts as 0 rather than as an average, so the figure is a
 * floor and never overstates the loss.
 */
export function competitorCoverageGap(
  keywords: readonly { volume: number | null }[],
  ownPositions: readonly (number | null)[],
): CompetitorCoverageGap {
  let rankedCount = 0;
  let missingVolume = 0;
  let totalVolume = 0;

  keywords.forEach((keyword, index) => {
    const volume = keyword.volume ?? 0;
    totalVolume += volume;
    if ((ownPositions[index] ?? null) !== null) rankedCount += 1;
    else missingVolume += volume;
  });

  return {
    rankedCount,
    keywordCount: keywords.length,
    missingVolume,
    totalVolume,
  };
}
