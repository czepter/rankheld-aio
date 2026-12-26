/**
 * Why a day has no figures (RANKH-160). A day goes blank when one keyword's
 * position is unknown on it (RANKH-138): its list ended early without the
 * domain (RANKH-115; before Platz 30 or with a hole, RANKH-169), or its
 * measurement failed, never ran or came back empty.
 * The readers that blank the day (buildSerpTrend, buildDomainDays) call
 * `unknownCause` at the very place they count the keyword as unknown, on the
 * carried data they decide by, so a blank day and its reasons cannot part.
 *
 * Pure.
 */
import type {
  SerpGapReason,
  SerpGapReasonKind,
} from "~~/shared/types/serp-rankings";

export type UnknownCause = {
  kind: SerpGapReasonKind;
  checkedDepth: number | null;
  measuredOn: string | null;
};

/** The measurement of a keyword's day, as the readers load it. */
export type GapMeasurement = {
  status: string;
  /** No task: the run was never posted ("Messung ausgeblieben", 0116). */
  providerTaskId?: string | null;
  /** The day it ran on; a carried copy keeps it. */
  measuredOn?: string;
};

/**
 * The outcome that leaves one keyword unknown on `date`. `row` is the stored
 * list the day counts with, or null when there is none; `checkedDepth` how far
 * that list was checked (listCoverage).
 */
export function unknownCause({
  date,
  measurement,
  row,
}: {
  date: string;
  measurement: GapMeasurement | null | undefined;
  row: { measuredOn?: string; checkedDepth: number | null } | null;
}): UnknownCause {
  const source = row?.measuredOn ?? measurement?.measuredOn ?? date;
  const measuredOn = source === date ? null : source;
  const status = measurement?.status;
  if (status === "failed") {
    return {
      kind: measurement?.providerTaskId ? "failed" : "missed",
      checkedDepth: null,
      measuredOn,
    };
  }
  if (status === "empty")
    return { kind: "empty", checkedDepth: null, measuredOn };
  // A measurement without a stored list that says neither: nothing arrived.
  if (!row) return { kind: "failed", checkedDepth: null, measuredOn };
  return {
    kind: "shortList",
    checkedDepth: row.checkedDepth ?? null,
    measuredOn,
  };
}

const ORDER: SerpGapReasonKind[] = ["shortList", "missed", "failed", "empty"];

/** One reason per kind, depth and measuring day, with its keyword count. */
export function summarizeGapReasons(
  causes: readonly UnknownCause[],
  of: SerpGapReason["of"] = "own",
): SerpGapReason[] {
  const byKey = new Map<string, SerpGapReason>();
  for (const cause of causes) {
    const key = `${cause.kind}|${cause.checkedDepth}|${cause.measuredOn}`;
    const found = byKey.get(key);
    if (found) found.count += 1;
    else byKey.set(key, { ...cause, count: 1, of });
  }
  return [...byKey.values()].sort(
    (left, right) =>
      ORDER.indexOf(left.kind) - ORDER.indexOf(right.kind) ||
      (left.measuredOn ?? "").localeCompare(right.measuredOn ?? "") ||
      (left.checkedDepth ?? 0) - (right.checkedDepth ?? 0),
  );
}

/**
 * The reasons of a competitor's day. A day blank for the own domain is blank
 * for every competitor (RANKH-144): the own reasons come first. The
 * competitor's own follow, without those that only repeat an own one.
 */
export function competitorGapReasons(
  own: readonly SerpGapReason[],
  competitor: readonly SerpGapReason[],
): SerpGapReason[] {
  const same = (left: SerpGapReason, right: SerpGapReason) =>
    left.kind === right.kind &&
    left.count === right.count &&
    left.checkedDepth === right.checkedDepth &&
    left.measuredOn === right.measuredOn;
  return [
    ...own.map((reason) => ({ ...reason, of: "own" as const })),
    ...competitor
      .filter((reason) => !own.some((entry) => same(entry, reason)))
      .map((reason) => ({ ...reason, of: "competitor" as const })),
  ];
}
