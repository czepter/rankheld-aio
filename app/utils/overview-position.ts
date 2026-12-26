import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type { RhSeriesColor } from "./rh-chart";
import type { SerpGapDay } from "~~/shared/types/serp-rankings";

type BoardSlice = Pick<CompetitorBoard, "ownDomain" | "series" | "ranking">;

export type PositionSeries = {
  key: "own" | "competitor";
  name: string;
  color: RhSeriesColor;
  points: Array<{ date: string; value: number | null }>;
  own: boolean;
  /** Why a point is null (RANKH-160). */
  gaps: SerpGapDay[];
};

/**
 * The project's average position against its strongest competitor. "Strongest"
 * is the first competitor of the board's ranking, which is ordered by
 * visibility: an average position over the few keywords a competitor happens
 * to rank for could beat the project with hardly any overlap.
 */
export function positionSeries(board: BoardSlice | null) {
  const own = board?.series.find((series) => series.own);
  if (!board || !own) return { series: [], competitor: null };

  const line = (
    key: PositionSeries["key"],
    name: string,
    color: RhSeriesColor,
    series: BoardSlice["series"][number],
  ): PositionSeries => ({
    key,
    name,
    color,
    points: series.points.map((point) => ({
      date: point.date,
      value: point.avgPosition,
    })),
    own: series.own,
    gaps: series.gaps ?? [],
  });

  const strongest = board.ranking.find((row) => !row.own);
  const theirs = board.series.find(
    (series) => !series.own && series.domain === strongest?.domain,
  );
  const competitor =
    strongest && theirs ? (strongest.label ?? strongest.domain) : null;

  return {
    series: [
      line("own", board.ownDomain || own.domain, "blue", own),
      ...(competitor && theirs
        ? [line("competitor", competitor, "orange", theirs)]
        : []),
    ],
    competitor,
  };
}

/** The same data as a table: one row per measured day, newest first. */
export function positionRows(series: readonly PositionSeries[]) {
  const dates = [
    ...new Set(series.flatMap((line) => line.points.map((p) => p.date))),
  ].sort((a, b) => b.localeCompare(a));
  const at = (key: PositionSeries["key"], date: string) =>
    series
      .find((line) => line.key === key)
      ?.points.find((point) => point.date === date)?.value ?? null;

  return dates.map((date) => ({
    date,
    own: at("own", date),
    competitor: at("competitor", date),
  }));
}
