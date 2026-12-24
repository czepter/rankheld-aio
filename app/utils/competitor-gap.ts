/* The duel table of one competitor: the gap bars and the derived counts. */
import {
  classifyCompetitorCell,
  type CompetitorCellState,
} from "~~/shared/utils/competitor-board";

type DuelRow = {
  own: { position: number | null };
  rival: { position: number | null };
  ownUnknown?: boolean;
  rivalUnknown?: boolean;
};

const TOP_TEN = 10;
/* A bar this short is still visible. */
const MIN_WIDTH = 6;

const isRanked = (row: DuelRow) =>
  row.own.position !== null || row.rival.position !== null;

/** Keywords on which at least one of the two ranks. */
export const duelRows = <T extends DuelRow>(rows: readonly T[]) =>
  rows.filter(isRanked);

/** The largest distance between two positions both sides really hold. */
export function maxPlaceDistance(rows: readonly DuelRow[]) {
  return Math.max(
    0,
    ...rows.map((row) =>
      row.own.position !== null && row.rival.position !== null
        ? Math.abs(row.rival.position - row.own.position)
        : 0,
    ),
  );
}

export type GapBar = {
  state: CompetitorCellState;
  /** Left: the rival stands ahead. Right: the own result does. */
  side: "left" | "right" | null;
  /** Percent of one half of the bar. */
  width: number;
  /** Places apart, positive when the own result is ahead; null if one side does not rank. */
  places: number | null;
};

/**
 * A level duel draws no bar. Where only one side ranks there is no distance to
 * scale, so the bar fills its half.
 */
export function gapBar(row: DuelRow, maxDistance: number): GapBar {
  if (row.ownUnknown || row.rivalUnknown) {
    return { state: "unknown", side: null, width: 0, places: null };
  }
  const state = classifyCompetitorCell(row.own.position, row.rival.position);
  const places =
    row.own.position !== null && row.rival.position !== null
      ? row.rival.position - row.own.position
      : null;
  if (state !== "ahead" && state !== "behind") {
    return { state, side: null, width: 0, places };
  }
  const share =
    places === null || maxDistance === 0
      ? 100
      : Math.min(100, (Math.abs(places) / maxDistance) * 100);
  return {
    state,
    side: state === "behind" ? "left" : "right",
    width: Math.max(MIN_WIDTH, share),
    places,
  };
}

/** How many keywords each side holds in the top 10. */
export function countTop10(rows: readonly DuelRow[]) {
  const within = (position: number | null) =>
    position !== null && position <= TOP_TEN;
  return {
    own: rows.filter((row) => within(row.own.position)).length,
    rival: rows.filter((row) => within(row.rival.position)).length,
  };
}
