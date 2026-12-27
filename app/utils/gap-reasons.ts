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

/** Minimum interactive target size (CSS px) per WCAG 2.2 AA 2.5.8. */
export const MIN_GAP_TARGET_PX = 24;

export type GapStrip = {
  date: string;
  /** Exact x coordinate of this day's point in chart pixels. */
  x: number;
  from: number;
  to: number;
  title: string;
  groups: GapGroup[];
  label: string;
};

export type GapHitTarget = {
  /** One or more consecutive gap strips served by this hit target. */
  strips: GapStrip[];
  left: number;
  right: number;
  width: number;
};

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
): GapStrip[] {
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
  return placed.flatMap(([date, x], index) => {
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
        x,
        ...bands[index]!,
        title: formatAxisDay(date, locale),
        groups,
        label: gapDayLabel(t, date, groups, locale),
      },
    ];
  });
}

function targetBoxFor(
  group: readonly GapStrip[],
  bounds: { min: number; max: number },
  minWidth: number,
) {
  const rawFrom = group[0]!.from;
  const rawTo = group.at(-1)!.to;
  const rawWidth = Math.max(rawTo - rawFrom, 0);
  const available = Math.max(bounds.max - bounds.min, 0);
  const width = Math.max(rawWidth, Math.min(minWidth, available));

  if (rawWidth >= width) {
    return { left: rawFrom, right: rawTo, width: rawWidth };
  }

  const center =
    group.length === 1 ? group[0]!.x : (group[0]!.x + group.at(-1)!.x) / 2;
  const left = Math.min(
    Math.max(bounds.min, center - width / 2),
    Math.max(bounds.min, bounds.max - width),
  );
  return { left, right: left + width, width };
}

/**
 * Turns gap strips into non-overlapping interactive hit targets of at least
 * `minWidth` CSS px (default 24 px, WCAG 2.2 AA 2.5.8, RANKH-166).
 *
 * When a day's band is narrower than `minWidth` (e.g. 28d/90d on a 390 px
 * viewport), its hit target expands to `minWidth` around its x coordinate.
 * Adjacent strips whose expanded targets would overlap are merged into one
 * non-overlapping target; every day inside remains reachable via pointer
 * position and the notice panel's prev/next steppers.
 */
export function gapHitTargets(
  strips: readonly GapStrip[],
  bounds: { min: number; max: number },
  minWidth = MIN_GAP_TARGET_PX,
): GapHitTarget[] {
  const EPS = 0.01;
  const targets: GapHitTarget[] = [];

  for (const strip of strips) {
    let current: GapHitTarget = {
      strips: [strip],
      ...targetBoxFor([strip], bounds, minWidth),
    };
    while (targets.length > 0 && current.left < targets.at(-1)!.right - EPS) {
      const previous = targets.pop()!;
      const merged = [...previous.strips, ...current.strips];
      current = {
        strips: merged,
        ...targetBoxFor(merged, bounds, minWidth),
      };
    }
    targets.push(current);
  }

  return targets;
}

/** Picks the strip inside a hit target closest to `xInChart`. */
export function closestGapStrip(
  target: GapHitTarget,
  xInChart: number,
): GapStrip {
  let closest = target.strips[0]!;
  let best = Math.abs(closest.x - xInChart);
  for (let index = 1; index < target.strips.length; index += 1) {
    const candidate = target.strips[index]!;
    const distance = Math.abs(candidate.x - xInChart);
    if (distance < best) {
      best = distance;
      closest = candidate;
    }
  }
  return closest;
}
