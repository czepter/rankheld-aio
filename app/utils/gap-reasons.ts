/* The reasons of a day without figures, as a chart says them (RANKH-160):
   "1 Keyword unbekannt: Liste nur bis Platz 30 geprüft". No value of the day,
   not even an interpolated one. */
import type { SerpGapDay, SerpGapReason } from "~~/shared/types/serp-rankings";
import { formatAxisDay, formatShortDay, pointBands } from "./rh-chart";

type Translate = (
  key: string,
  named?: Record<string, unknown>,
  plural?: number,
) => string;

/** One reason in a line. */
export function gapReasonText(
  t: Translate,
  reason: SerpGapReason,
  locale = "de",
) {
  const cause =
    reason.kind === "shortList"
      ? reason.checkedDepth
        ? t("serp.gaps.shortList", { depth: reason.checkedDepth })
        : t("serp.gaps.shortListNoDepth")
      : t(`serp.gaps.${reason.kind}`);
  const carried = reason.measuredOn
    ? ` (${t("serp.gaps.carried", { date: formatShortDay(reason.measuredOn, locale) })})`
    : "";
  return `${t("serp.gaps.keywords", { count: reason.count }, reason.count)}: ${cause}${carried}`;
}

/** A line of a chart on one day: its name, whether it is the own domain, and
 *  why it has no value then. */
export type GapEntry = {
  name: string;
  own: boolean;
  reasons: readonly SerpGapReason[];
};

export type GapGroup = { heading: string | null; lines: string[] };

/**
 * Everything a chart says about one day. The own domain's reasons stand once,
 * under its name, however many lines they blank; each competitor follows with
 * its own. A chart of one line needs no names.
 */
export function gapGroups(
  t: Translate,
  entries: readonly GapEntry[],
  locale = "de",
  named = entries.length > 1,
): GapGroup[] {
  const key = (reason: SerpGapReason) =>
    `${reason.kind}|${reason.count}|${reason.checkedDepth}|${reason.measuredOn}`;
  const ownName =
    entries.find((entry) => entry.own)?.name ?? t("serp.gaps.ownDomain");
  const own = new Map<string, SerpGapReason>();
  const groups: GapGroup[] = [];
  for (const entry of entries) {
    const mine: string[] = [];
    for (const reason of entry.reasons) {
      if (reason.of === "own" || entry.own) own.set(key(reason), reason);
      else mine.push(gapReasonText(t, reason, locale));
    }
    if (mine.length > 0) {
      groups.push({ heading: named ? entry.name : null, lines: mine });
    }
  }
  if (own.size > 0) {
    groups.unshift({
      heading: named ? ownName : null,
      lines: [...own.values()].map((reason) =>
        gapReasonText(t, reason, locale),
      ),
    });
  }
  return groups;
}

/** The text a screen reader hears on the day's strip. */
export function gapDayLabel(
  t: Translate,
  date: string,
  groups: readonly GapGroup[],
  locale = "de",
) {
  const parts = groups.map((group) =>
    group.heading
      ? `${group.heading}: ${group.lines.join("; ")}`
      : group.lines.join("; "),
  );
  return [
    t("serp.gaps.noValue", { date: formatAxisDay(date, locale) }),
    ...parts,
  ].join(". ");
}

/** The reasons of `date` in a list of gap days; none when it has a value. */
export const reasonsOn = (
  gaps: readonly SerpGapDay[] | undefined,
  date: string,
) => gaps?.find((day) => day.date === date)?.reasons ?? [];

/**
 * The strips of a line chart's days without a value: one per point date on
 * which a line is null for a reason, as wide as the room around the point.
 * `start` and `end` bound the plot.
 */
export function gapStrips(
  t: Translate,
  lines: readonly {
    name: string;
    own?: boolean;
    points: readonly { date: string; value: number | null; x: number }[];
    gaps?: readonly SerpGapDay[];
  }[],
  plot: { start: number; end: number },
  locale = "de",
) {
  const xByDate = new Map<string, number>();
  for (const line of lines) {
    for (const point of line.points) xByDate.set(point.date, point.x);
  }
  const placed = [...xByDate].sort(([, left], [, right]) => left - right);
  const bands = pointBands(
    placed.map(([, x]) => x),
    plot.start,
    plot.end,
  );
  return placed.flatMap(([date], index) => {
    const entries = lines.flatMap((line) => {
      const point = line.points.find((entry) => entry.date === date);
      const reasons = reasonsOn(line.gaps, date);
      return point && point.value === null && reasons.length > 0
        ? [{ name: line.name, own: line.own ?? false, reasons }]
        : [];
    });
    if (entries.length === 0) return [];
    const groups = gapGroups(t, entries, locale, lines.length > 1);
    return [
      {
        date,
        ...bands[index]!,
        title: formatAxisDay(date, locale),
        groups,
        label: gapDayLabel(t, date, groups, locale),
      },
    ];
  });
}
