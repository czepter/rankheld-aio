import { shiftIsoDay } from "./iso-day";
import { localeTag } from "~~/shared/utils/locale-tag";

/* Geometry of the overview charts (RhBarChart, RhLineChart, ...). */

export type RhSeriesColor =
  "blue" | "blue2" | "blue3" | "orange" | "green" | "grey" | "red";

export const RH_SERIES_COLOR: Record<RhSeriesColor, string> = {
  blue: "var(--blue)",
  blue2: "var(--blue-2)",
  blue3: "var(--blue-3)",
  orange: "var(--orange)",
  green: "var(--green)",
  grey: "var(--grey-series)",
  red: "var(--red)",
};

/** A step of 1, 2, 2.5 or 5 times a power of ten giving about `count` steps. */
export function niceStep(span: number, count: number) {
  const rough = span / count;
  if (!(rough > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const factor = [1, 2, 2.5, 5, 10].find((f) => f * power >= rough)!;
  return factor * power;
}

const range = (from: number, to: number, step: number) =>
  Array.from(
    { length: Math.round((to - from) / step) + 1 },
    (_, index) => from + index * step,
  );

/** Ticks of a count axis: from zero to a round value at or above the maximum. */
export function countTicks(max: number, count = 3) {
  const step = Math.max(1, Math.ceil(niceStep(max, count)));
  return range(0, Math.max(1, Math.ceil(max / step)) * step, step);
}

/**
 * Ticks of a position axis, which spans the data instead of starting at zero.
 * There is no position above 1, so the axis never goes below it.
 */
export function positionTicks(values: readonly number[], count = 4) {
  if (values.length === 0) return [1, 10];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = Math.max(1, Math.ceil(niceStep(max - min, count)));
  const low = Math.floor(min / step) * step;
  const high = Math.max(Math.ceil(max / step) * step, low + step);
  const ticks = range(low, high, step);

  return ticks[0]! < 1 ? [1, ...ticks.filter((tick) => tick > 1)] : ticks;
}

/**
 * A sparkline in a box of `width` x `height`: one point per day of the axis, a
 * gap splits line and area, a lone day is a dot and a flat series runs through
 * the middle. Null when no day has a value, so that nothing is drawn.
 */
export function sparklineGeometry(
  values: ReadonlyArray<number | null>,
  box: { width: number; height: number; pad?: number },
  inverted = false,
) {
  const known = values.filter((value): value is number => value !== null);
  if (known.length === 0) return null;

  const pad = box.pad ?? 2;
  const domain = { min: Math.min(...known), max: Math.max(...known) };
  const plot = { top: pad, height: box.height - pad * 2 };
  const x = (index: number) =>
    values.length === 1
      ? box.width / 2
      : (index * box.width) / (values.length - 1);
  const y = (value: number) =>
    domain.min === domain.max
      ? box.height / 2
      : scaleY(value, domain, plot, inverted);
  const round = (value: number) => Math.round(value * 100) / 100;

  const runs = lineSegments(
    values.map((value, index) => ({ value, x: round(x(index)) })),
  ).map((run) =>
    run.map((point) => ({ x: point.x, y: round(y(point.value)) })),
  );
  const path = (run: Array<{ x: number; y: number }>) =>
    run.map((point) => `${point.x},${point.y}`).join(" ");

  return {
    lines: runs.filter((run) => run.length > 1).map(path),
    areas: runs
      .filter((run) => run.length > 1)
      .map(
        (run) =>
          `${run[0]!.x},${box.height} ${path(run)} ${run.at(-1)!.x},${box.height}`,
      ),
    dots: runs.filter((run) => run.length === 1).map((run) => run[0]!),
  };
}

/**
 * Ticks of a percent axis. It spans the data like the position axis, never
 * leaves 0 to 100, and keeps a height when every value is the same.
 */
export function percentTicks(values: readonly number[], count = 4) {
  if (values.length === 0) return [0, 50, 100];
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  const min = clamp(Math.min(...values));
  const max = clamp(Math.max(...values));

  if (min === max) {
    const low = Math.max(0, Math.floor(min) - 1);
    return range(low, Math.min(100, Math.max(Math.ceil(max) + 1, low + 2)), 1);
  }

  const step = Math.max(1, niceStep(max - min, count));
  return range(
    Math.max(0, Math.floor(min / step) * step),
    Math.min(100, Math.ceil(max / step) * step),
    step,
  );
}

/**
 * Ticks of a percentage or ratio axis: from zero to a round value at or above
 * the maximum. The step may be a fraction, so values below 1 stay readable.
 */
export function ratioTicks(max: number, count = 4) {
  if (!(max > 0)) return [0, 1];
  const step = niceStep(max, count);
  const top = Math.ceil(max / step - 1e-9) * step;
  /* Rounded, so 3 × 0.2 is not printed as 0.6000000000000001. */
  return range(0, top, step).map((tick) => Number(tick.toPrecision(12)));
}

/** What a line chart's y axis measures. */
export type RhAxisKind = "position" | "count" | "ratio" | "percent";

export function axisTicks(values: readonly number[], axis: RhAxisKind) {
  if (axis === "position") return positionTicks(values);
  if (axis === "percent") return percentTicks(values);
  const max = Math.max(0, ...values);
  return axis === "count" ? countTicks(max, 4) : ratioTicks(max);
}

/** Pixel position of a value; inverted puts the smallest value on top. */
export function scaleY(
  value: number,
  domain: { min: number; max: number },
  plot: { top: number; height: number },
  inverted = false,
) {
  const share = (value - domain.min) / (domain.max - domain.min || 1);
  return plot.top + (inverted ? share : 1 - share) * plot.height;
}

/** Every day from start to end, both included. */
export function listDays(startDate: string, endDate: string) {
  const days: string[] = [];
  for (let day = startDate; day <= endDate; day = shiftIsoDay(day, 1)) {
    days.push(day);
  }
  return days;
}

/**
 * One entry per day of the window, or from the first to the last day with a
 * point when there is none; a day without a point is a gap.
 */
export function dailySeries<T extends { date: string }>(
  points: readonly T[],
  window: { startDate: string; endDate: string } | null,
  value: (point: T) => number | null,
) {
  const dates = points.map((point) => point.date).sort();
  const first = window?.startDate ?? dates[0];
  const last = window?.endDate ?? dates.at(-1);
  if (first === undefined || last === undefined) return [];

  const byDate = new Map(points.map((point) => [point.date, point]));
  return listDays(first, last).map((date) => {
    const point = byDate.get(date);
    return point ? value(point) : null;
  });
}

/** About `wanted` evenly spread indexes, always the first and the last. */
export function tickIndexes(length: number, wanted = 5) {
  if (length <= 0) return [];
  if (length <= wanted) return Array.from({ length }, (_, index) => index);
  return Array.from({ length: wanted }, (_, index) =>
    Math.round((index * (length - 1)) / (wanted - 1)),
  );
}

/** How many dates fit under a plot, at about 60px each. Both ends stay. */
export const xTickCount = (plotWidth: number) =>
  Math.min(5, Math.max(2, Math.floor(plotWidth / 60) + 1));

/**
 * `tickIndexes` for bars `step` pixels apart: as many labels as can keep `gap`
 * pixels between the closest two, at most `most`, never fewer than two. The
 * even spread rounds, so the closest two are not the average distance apart.
 */
export function fittingTicks(
  length: number,
  step: number,
  gap: number,
  most = 7,
) {
  let wanted = Math.min(most, length);
  while (wanted > 2 && Math.floor((length - 1) / (wanted - 1)) * step < gap) {
    wanted -= 1;
  }
  return tickIndexes(length, wanted);
}

/**
 * Where an arrow key, Home or End moves from `current` in a row of `length`
 * items that is one tab stop. Null for any other key.
 */
export function rovingIndex(current: number, key: string, length: number) {
  const targets: Record<string, number> = {
    ArrowLeft: current - 1,
    ArrowRight: current + 1,
    Home: 0,
    End: length - 1,
  };
  if (length <= 0 || !(key in targets)) return null;
  return Math.min(length - 1, Math.max(0, targets[key]!));
}

/**
 * Top-left corner of the label of a focused bar: centred just above it, and
 * moved only as far as needed to stay inside the plot sideways (right of the y
 * labels) and between the top of the chart and its zero line. In a plot
 * narrower than the label the left edge wins.
 */
export function placeBarLabel(
  bar: { centre: number; top: number },
  label: { width: number; height: number },
  plot: { left: number; right: number; bottom: number },
  gap = 6,
) {
  const rightmost = plot.right - label.width;
  const end = Math.min(bar.top, plot.bottom) - gap;

  return {
    left: Math.max(
      plot.left,
      Math.min(bar.centre - label.width / 2, rightmost),
    ),
    top: Math.max(0, end - label.height),
  };
}

/**
 * Outline of a bar that stands on `base` and ends at `tip`, above or below it.
 * Only the two corners at the tip are round, so the bar sits flat on its zero
 * line.
 */
export function barPath(
  bar: { x: number; width: number; base: number; tip: number },
  radius = 2,
) {
  const { x, width, base, tip } = bar;
  const r = Math.min(radius, width / 2, Math.abs(base - tip));
  const inner = tip < base ? tip + r : tip - r;

  return `M${x},${base}V${inner}Q${x},${tip} ${x + r},${tip}H${x + width - r}Q${x + width},${tip} ${x + width},${inner}V${base}Z`;
}

/** Index of a note day on a day axis, null when the chart does not show it. */
export function markIndex(date: string, days: readonly string[]) {
  const index = days.indexOf(date);
  return index === -1 ? null : index;
}

/**
 * Splits a line at its gaps. A null value ends the current run, so a day
 * without a known position is never drawn as zero.
 */
export function lineSegments<T extends { value: number | null }>(
  points: readonly T[],
) {
  const segments: Array<Array<T & { value: number }>> = [];
  let open = false;

  for (const point of points) {
    if (point.value === null) {
      open = false;
      continue;
    }
    if (!open) segments.push([]);
    segments.at(-1)!.push(point as T & { value: number });
    open = true;
  }

  return segments;
}

/**
 * The dashed links between the runs of `lineSegments` (RANKH-160): from the
 * last measured point before a gap to the first one after it. Nothing before
 * the first or after the last measured point, and no value is made up. Only
 * across nulls that `isGap` calls gaps: a null that is a measured "none", such
 * as no average position without a ranking keyword, stays open.
 */
export function lineBridges<T extends { value: number | null }>(
  points: readonly T[],
  isGap: (point: T) => boolean = () => true,
) {
  const bridges: Array<{
    from: T & { value: number };
    to: T & { value: number };
  }> = [];
  let from: (T & { value: number }) | null = null;
  let open = true;
  let skipped = false;
  for (const point of points) {
    if (point.value === null) {
      skipped = true;
      open &&= isGap(point);
      continue;
    }
    const to = point as T & { value: number };
    if (from && skipped && open) bridges.push({ from, to });
    from = to;
    open = true;
    skipped = false;
  }
  return bridges;
}

/**
 * The stretch of the x axis each of `xs` (sorted) owns: halfway to its
 * neighbours, the first and last reaching `start` and `end`. A gap day is a
 * target as wide as the room around it, not a point.
 */
export function pointBands(xs: readonly number[], start: number, end: number) {
  return xs.map((x, index) => ({
    from: index === 0 ? start : (xs[index - 1]! + x) / 2,
    to: index === xs.length - 1 ? end : (x + xs[index + 1]!) / 2,
  }));
}

/**
 * Moves end labels apart until they are `gap` pixels from each other and keeps
 * them inside [min, max]. Returns them in the order they came in.
 */
export function nudgeLabels(
  positions: readonly number[],
  gap: number,
  bounds: { min: number; max: number },
) {
  const order = positions
    .map((y, index) => ({ y, index }))
    .sort((a, b) => a.y - b.y);

  order.forEach((label, k) => {
    const above = order[k - 1];
    label.y = Math.max(label.y, above ? above.y + gap : bounds.min);
  });
  for (let k = order.length - 1; k >= 0; k -= 1) {
    const below = order[k + 1];
    order[k]!.y = Math.min(order[k]!.y, below ? below.y - gap : bounds.max);
  }

  const result = [...positions];
  for (const label of order) result[label.index] = label.y;
  return result;
}

const dayFormat = (options: Intl.DateTimeFormatOptions) => {
  const byTag = new Map<string, Intl.DateTimeFormat>();
  return (locale: string) => {
    const tag = localeTag(locale);
    const format =
      byTag.get(tag) ??
      new Intl.DateTimeFormat(tag, { ...options, timeZone: "UTC" });
    byTag.set(tag, format);
    return format;
  };
};

const axisDay = dayFormat({ day: "numeric", month: "short" });
const shortDay = dayFormat({ day: "2-digit", month: "2-digit" });

const utc = (isoDay: string) => new Date(`${isoDay}T00:00:00Z`);

/** "31. Okt." */
export const formatAxisDay = (isoDay: string, locale = "de") =>
  axisDay(locale).format(utc(isoDay));

/** "27.11." */
export const formatShortDay = (isoDay: string, locale = "de") =>
  shortDay(locale).format(utc(isoDay));

/**
 * "11.11.–08.12." for a period inside one year; across a year boundary both
 * ends carry their year, "29.12.2025–25.01.2026", so it cannot be misread.
 */
export function formatDayRange(startDate: string, endDate: string) {
  if (startDate === endDate) return formatShortDay(startDate);
  if (startDate.slice(0, 4) === endDate.slice(0, 4)) {
    return `${formatShortDay(startDate)}–${formatShortDay(endDate)}`;
  }
  const full = (isoDay: string) =>
    `${formatShortDay(isoDay)}${isoDay.slice(0, 4)}`;
  return `${full(startDate)}–${full(endDate)}`;
}
