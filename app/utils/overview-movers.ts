import type { MoverRow, MoverSource } from "~~/shared/types/movers";
import { displayProjectRelativeUrl } from "./prototype-format";
import { deltaTone, type DeltaTone } from "~~/shared/utils/rh-delta";

export const OVERVIEW_MOVERS_PER_LIST = 5;

const SOURCE_ORDER: readonly MoverSource[] = ["gsc", "serp", "onpage"];

const SOURCE_LABEL: Record<MoverSource, string> = {
  gsc: "Search Console",
  serp: "SERP Tracking",
  onpage: "OnPage",
};

/* A lower LCP is better; for positions the delta is already signed so that
   positive means improved. */
const isImprovement = (row: MoverRow) =>
  row.source === "onpage" ? row.delta < 0 : row.delta > 0;

/**
 * Movements of different sources have different units and cannot be ranked
 * against each other, so each source is sorted on its own and the lists are
 * dealt in turn.
 */
function interleaveBySource(rows: readonly MoverRow[]) {
  const queues = SOURCE_ORDER.map((source) =>
    rows
      .filter((row) => row.source === source)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)),
  );
  const longest = Math.max(0, ...queues.map((queue) => queue.length));

  return Array.from({ length: longest }, (_, index) =>
    queues.flatMap((queue) => queue.slice(index, index + 1)),
  ).flat();
}

export function splitMovers(rows: readonly MoverRow[]) {
  const moved = rows.filter((row) => row.delta !== 0);
  const pick = (winners: boolean) =>
    interleaveBySource(
      moved.filter((row) => isImprovement(row) === winners),
    ).slice(0, OVERVIEW_MOVERS_PER_LIST);

  return { winners: pick(true), losers: pick(false) };
}

const number = (value: number, digits: number) =>
  new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

/** "14 → 6" in the unit of the source, or what a missing side means. */
function movementText(row: MoverRow) {
  const { source, before, after } = row;

  if (source === "serp") {
    if (before === null) return "neu in den Top 100";
    if (after === null) return "aus Top 100";
    return `Position ${number(before, 0)} → ${number(after, 0)}`;
  }

  if (before === null || after === null) return null;

  return source === "gsc"
    ? `Position ${number(before, 1)} → ${number(after, 1)}`
    : `LCP ${number(before, 1)} s → ${number(after, 1)} s`;
}

function deltaText(row: MoverRow) {
  const sign = row.delta > 0 ? "+" : "−";
  const size = Math.abs(row.delta);

  if (row.source === "serp") {
    return `${sign}${number(size, 0)} ${size === 1 ? "Platz" : "Plätze"}`;
  }
  return row.source === "gsc"
    ? `${sign}${number(size, 1)} Positionen`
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

export function presentMover(
  row: MoverRow,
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
    secondary: [SOURCE_LABEL[row.source], movementText(row)]
      .filter(Boolean)
      .join(" · "),
    value: deltaText(row),
    tone: deltaTone(row.delta, { lowerIsBetter: isUrl }),
    path: row.path,
  };
}
