/**
 * The ten things a ranking alert can be. Deliberately a union in code, not
 * a database enum — see the project's no-DB-enums rule.
 */
export type RankingAlertKind =
  | "drop"
  | "gain"
  | "entered_top3"
  | "reentered_top3"
  | "left_top3"
  | "entered_top10"
  | "reentered_top10"
  | "left_top10"
  | "overtaken"
  | "lost";

/**
 * How a keyword has been jumping around over its last `measurements`
 * measurements: the range of its ranked positions, and whether it also
 * dropped out of the results at times.
 */
export type PositionVolatility = {
  best: number;
  worst: number;
  unranked: boolean;
  measurements: number;
};

export type RankingAlertItem = {
  kind: RankingAlertKind;
  keyword: string;
  /** null when the keyword was unranked before or after the move. */
  previousPosition: number | null;
  position: number | null;
  searchVolume: number | null;
  /**
   * UTC day (`YYYY-MM-DD`) of the measurement that raised the alert. It can be
   * older than the mail: a measurement is only evaluated once it has settled.
   */
  measuredOn: string;
  /**
   * Set on `overtaken`, and on a movement alert when a competitor passed the
   * keyword on the same night: the row then carries both labels instead of
   * the keyword appearing twice.
   */
  competitorDomain?: string;
  competitorPosition?: number;
  /** Set when the keyword's recent ranks jump around; see `detectVolatility`. */
  volatility?: PositionVolatility;
};
