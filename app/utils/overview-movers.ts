import type { MoverRow, MoverSource } from "~~/shared/types/movers";
import { displayProjectRelativeUrl } from "./prototype-format";
import { deltaTone, type DeltaTone } from "~~/shared/utils/rh-delta";
import { daySpan, type DaySpan } from "~~/shared/utils/day-span";
import {
  movedUp,
  movementEnds,
  movementPlaces,
} from "~~/shared/utils/rank-movement";
import { movementChip, type Translate } from "./serp-section";

export const OVERVIEW_MOVERS_PER_LIST = 5;

const SOURCE_ORDER: readonly MoverSource[] = ["gsc", "serp", "onpage"];

/* i18n keys of the source names. */
const SOURCE_LABEL: Record<MoverSource, string> = {
  gsc: "overview.movers.searchConsole",
  serp: "nav.groups.serpTracking",
  onpage: "nav.groups.onpage",
};

/* A lower LCP is better; for positions the delta is already signed so that
   positive means improved. */
const isImprovement = (row: MoverRow) =>
  row.movement
    ? movedUp(row.movement)
    : row.source === "onpage"
      ? (row.delta ?? 0) < 0
      : (row.delta ?? 0) > 0;

/** How far a row moved, for ordering: a SERP row by the shared rule, which
   counts "4 → 30+" as at least 27 places at depth 30 (RANKH-148). */
const size = (row: MoverRow) =>
  Math.abs(row.movement ? movementPlaces(row.movement) : (row.delta ?? 0));

/**
 * Movements of different sources have different units and cannot be ranked
 * against each other, so each source is sorted on its own and the lists are
 * dealt in turn.
 */
function interleaveBySource(rows: readonly MoverRow[]) {
  const queues = SOURCE_ORDER.map((source) =>
    rows
      .filter((row) => row.source === source)
      .sort((a, b) => size(b) - size(a)),
  );
  const longest = Math.max(0, ...queues.map((queue) => queue.length));

  return Array.from({ length: longest }, (_, index) =>
    queues.flatMap((queue) => queue.slice(index, index + 1)),
  ).flat();
}

export function splitMovers(rows: readonly MoverRow[]) {
  const moved = rows.filter((row) => size(row) !== 0);
  const pick = (winners: boolean) =>
    interleaveBySource(
      moved.filter((row) => isImprovement(row) === winners),
    ).slice(0, OVERVIEW_MOVERS_PER_LIST);

  return { winners: pick(true), losers: pick(false) };
}

/**
 * The days the SERP rows of a list come from, as the SERP overview names its
 * own lists (RANKH-144). Only SERP rows carry a measured day: the other
 * sources of the list are left out rather than given a day they lack.
 */
export function serpMoversAsOf(rows: readonly MoverRow[]): DaySpan | null {
  return daySpan(
    rows
      .filter((row) => row.source === "serp")
      .map((row) => row.measuredOn ?? null),
  );
}

const number = (value: number, digits: number) =>
  new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

/** "14 → 6" in the unit of the source; nothing without both values. */
function movementText(row: MoverRow, t: Translate) {
  const { source, before, after } = row;

  /* As the SERP overview writes it: "Position 4 → 30+". */
  if (row.movement) {
    return t("serp.overview.movers.position", movementEnds(row.movement));
  }

  if (before === null || after === null) return null;

  if (source === "onpage") {
    return t("overview.movers.lcp", {
      from: number(before, 1),
      to: number(after, 1),
    });
  }

  const digits = source === "serp" ? 0 : 1;
  return t("serp.overview.movers.position", {
    from: number(before, digits),
    to: number(after, digits),
  });
}

function deltaText(row: MoverRow, t: Translate) {
  /* Left or entered the list: a word, no made-up number. */
  if (row.movement && row.movement.kind !== "moved") {
    return movementChip(t, row.movement);
  }
  const delta = row.delta ?? 0;
  const sign = delta > 0 ? "+" : "−";
  const size = Math.abs(delta);

  if (row.source === "serp") {
    return t(
      "overview.movers.places",
      { sign, n: number(size, 0) },
      size === 1 ? 1 : 2,
    );
  }
  return row.source === "gsc"
    ? t("overview.movers.positions", { sign, n: number(size, 1) })
    : `${sign}${number(size, 1)} s`;
}

export type OverviewMover = {
  key: string;
  source: MoverSource;
  label: string;
  mono: boolean;
  secondary: string;
  value: string;
  tone: DeltaTone;
  path: string | null;
};

/**
 * One row of the dashboard's winners or losers, in the language of `t`. The
 * SERP rows are written as the SERP overview writes them. Numbers keep the
 * German format (RANKH-146).
 */
export function presentMover(
  row: MoverRow,
  t: Translate,
  projectDomain?: string | null,
): OverviewMover {
  const isUrl = row.source === "onpage";

  return {
    key: row.key,
    source: row.source,
    label: isUrl
      ? displayProjectRelativeUrl(row.label, projectDomain)
      : row.label,
    mono: isUrl,
    secondary: [t(SOURCE_LABEL[row.source], {}), movementText(row, t)]
      .filter(Boolean)
      .join(" · "),
    value: deltaText(row, t),
    tone: row.movement
      ? movedUp(row.movement)
        ? "better"
        : "worse"
      : deltaTone(row.delta, { lowerIsBetter: isUrl }),
    path: row.path,
  };
}
