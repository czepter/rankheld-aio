/*
 * Visual encoding for the competitor trend chart and ranking table (RANKH-167).
 *
 * Every series combines a high-contrast colour token (>= 3:1 against light and
 * dark card/surface backgrounds) with a unique dash pattern and a unique
 * geometric marker shape, mirrored identically in the chart and its legend.
 * None of the dash patterns resembles the thin dotted gap bridge ("2 3").
 */

export type SeriesMarkerShape =
  "circle" | "square" | "diamond" | "triangle" | "ring" | "cross";

export type CompetitorSeriesStyle = {
  /** CSS custom property name, e.g. "--orange". */
  token: string;
  /** Ready-to-use CSS colour reference, e.g. "var(--orange)". */
  stroke: string;
  /** SVG stroke-dasharray; empty string means solid. */
  dash: string;
  /** Crisp butt caps on dashed lines so gaps never close up; round on solid. */
  linecap: "round" | "butt";
  /** Line thickness in CSS pixels. */
  width: number;
  /** Geometric marker rendered on measured curve points and in the legend. */
  marker: SeriesMarkerShape;
};

/** The link across a gap: thinner than every series and dotted, never dashed. */
export const COMPETITOR_BRIDGE = {
  width: 1,
  dash: "2 3",
  dot: 2,
} as const;

export const OWN_SERIES_STYLE: CompetitorSeriesStyle = {
  token: "--blue",
  stroke: "var(--blue)",
  dash: "",
  linecap: "round",
  width: 2.6,
  marker: "circle",
};

/**
 * Five competitor encodings in rank order. Each has:
 * - >= 3.8:1 contrast against --card, --surface and --card-2 in light & dark
 * - a unique stroke-dasharray (every dashed pattern has a dash >= 2x the
 *   bridge's dot and longer than its own spaces)
 * - a unique marker shape so every competitor stays unmistakable in greyscale
 *   at both 1440 px and 390 px, in the chart and in the legend.
 */
export const COMPETITOR_SERIES_STYLES: readonly CompetitorSeriesStyle[] = [
  {
    token: "--orange",
    stroke: "var(--orange)",
    dash: "",
    linecap: "round",
    width: 1.8,
    marker: "square",
  },
  {
    token: "--comp-2",
    stroke: "var(--comp-2)",
    dash: "12 4",
    linecap: "butt",
    width: 1.8,
    marker: "diamond",
  },
  {
    token: "--comp-3",
    stroke: "var(--comp-3)",
    dash: "5 3",
    linecap: "butt",
    width: 1.8,
    marker: "triangle",
  },
  {
    token: "--comp-4",
    stroke: "var(--comp-4)",
    dash: "9 3 2 3",
    linecap: "butt",
    width: 1.8,
    marker: "ring",
  },
  {
    token: "--comp-5",
    stroke: "var(--comp-5)",
    dash: "10 3 2 2.5 2 3",
    linecap: "butt",
    width: 1.8,
    marker: "cross",
  },
] as const;

export const COMPETITOR_STROKES = COMPETITOR_SERIES_STYLES.map(
  (style) => style.stroke,
);

export function competitorSeriesStyle(rank: number): CompetitorSeriesStyle {
  const index = Math.max(
    0,
    Math.min(rank, COMPETITOR_SERIES_STYLES.length - 1),
  );
  return COMPETITOR_SERIES_STYLES[index]!;
}

/**
 * Picks measured vertices along a line's runs so its marker shape stays
 * legible at both 390 px and 1440 px without crowding. Always marks single-
 * point runs and the latest measured vertex of each run.
 */
export function sampleMarkerPoints<T extends { x: number; y: number }>(
  runs: readonly (readonly T[])[],
  minSpacing = 64,
): T[] {
  const picked: T[] = [];
  for (const run of runs) {
    if (run.length === 0) continue;
    if (run.length === 1) {
      picked.push(run[0]!);
      continue;
    }
    const last = run.at(-1)!;
    let lastX = -Infinity;
    for (let index = 0; index < run.length - 1; index += 1) {
      const point = run[index]!;
      const farFromPrevious = point.x - lastX >= minSpacing;
      const farFromEnd = last.x - point.x >= minSpacing * 0.6;
      if (farFromPrevious && farFromEnd) {
        picked.push(point);
        lastX = point.x;
      }
    }
    picked.push(last);
  }
  return picked;
}

/** Polygon points string for diamond or upward triangle centered at (cx, cy). */
export function markerPolygon(
  shape: "diamond" | "triangle",
  cx: number,
  cy: number,
  r = 4,
) {
  if (shape === "diamond") {
    return `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
  }
  const base = Math.round(r * 0.8 * 10) / 10;
  return `${cx},${cy - r} ${cx + r},${cy + base} ${cx - r},${cy + base}`;
}

/** Path data for a diagonal cross centered at (cx, cy). */
export function markerCrossPath(cx: number, cy: number, r = 3.2) {
  return `M${cx - r},${cy - r}L${cx + r},${cy + r}M${cx + r},${cy - r}L${cx - r},${cy + r}`;
}
