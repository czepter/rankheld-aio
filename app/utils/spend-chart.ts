/* The numbers behind the cost history charts: axis, running totals, colours.
   Pure, so the components only place what is computed here. */

export type SpendColumn = {
  key: string;
  /** Under the axis, when it is not left out. */
  label: string;
  /** Head of the card, e.g. "Mi, 9. Dez". */
  title: string;
  calls: number;
  byFeature: Record<string, number>;
};

export type SpendSeries = { feature: string; label: string; color: string };

/** Colour of a feature's segment and swatch, by its place in `FEATURE_ORDER`. */
const SERIES = [
  "var(--blue)",
  "var(--orange)",
  "var(--grey-series)",
  "var(--blue-3)",
  "var(--chart-mark)",
  "var(--blue-2)",
];

/**
 * A feature keeps its colour whatever the period: known ones by this order,
 * the rest after them in the order they come.
 */
const FEATURE_ORDER = [
  "rank_tracking",
  "backlinks",
  "paa_live",
  "search_volume",
  "keyword_research",
  "domain_research",
];

export function featureColors(features: readonly string[]) {
  const known = FEATURE_ORDER.filter((feature) => features.includes(feature));
  const rest = features.filter((feature) => !FEATURE_ORDER.includes(feature));
  const order = [...known, ...rest];
  return Object.fromEntries(
    order.map((feature, index) => [feature, SERIES[index % SERIES.length]!]),
  ) as Record<string, string>;
}

const STEPS = [1, 2, 3, 4, 5, 6, 8, 10];

/** Four equal steps up to a round maximum that holds `value`, whole units. */
export function axisFor(value: number): { max: number; ticks: number[] } {
  const wanted = Math.max(value, 0) / 4;
  let scale = 1;
  while (wanted > 10 * scale) scale *= 10;
  const step = STEPS.map((candidate) => candidate * scale).find(
    (candidate) => candidate >= wanted,
  )!;
  return { max: step * 4, ticks: [0, 1, 2, 3, 4].map((i) => i * step) };
}

/** Running total: the entry at `i` is the sum of the first `i + 1` values. */
export function runningTotal(values: readonly number[]): number[] {
  let total = 0;
  return values.map((value) => (total += value));
}

/**
 * Pushes labels that would touch apart. `positions` are percentages from the
 * bottom; the result keeps their order and keeps every label at least `gap`
 * apart where the room allows.
 */
export function spreadLabels(
  positions: readonly number[],
  gap: number,
): number[] {
  const order = positions
    .map((position, index) => ({ position, index }))
    .sort((a, b) => a.position - b.position);
  const placed = new Array<number>(positions.length);
  let floor = -Infinity;
  for (const entry of order) {
    const at = Math.max(entry.position, floor);
    placed[entry.index] = at;
    floor = at + gap;
  }
  /* Whatever was pushed above the top is moved back down. */
  const top = Math.max(...placed);
  if (top > 100) {
    const over = top - 100;
    return placed.map((position) => position - over);
  }
  return placed;
}
