/* The traffic light of a lab figure. Scores follow the Lighthouse bands, the
   three Web Vitals their published limits; the other figures have no light. */
import { scoreRating } from "./lighthouse";
import type { LightColor } from "./page-comparison-rows";

export type LighthouseMetric =
  | "performance"
  | "accessibility"
  | "bestPractices"
  | "seo"
  | "lcp"
  | "cls"
  | "tbt"
  | "ttfb"
  | "totalByteWeight"
  | "requestCount";

const SCORES = new Set<LighthouseMetric>([
  "performance",
  "accessibility",
  "bestPractices",
  "seo",
]);

const bands = (
  value: number,
  good: number,
  fair: number,
): LightColor => (value <= good ? "g" : value <= fair ? "y" : "r");

/** LCP in seconds, CLS as is, TBT in milliseconds. */
export function lighthouseLight(
  metric: LighthouseMetric,
  value: number | null | undefined,
): LightColor | null {
  if (typeof value !== "number" || Number.isNaN(value)) return null;
  if (SCORES.has(metric)) {
    const rating = scoreRating(value);
    return rating === "good" ? "g" : rating === "needs-improvement" ? "y" : "r";
  }
  switch (metric) {
    case "lcp":
      return bands(value, 2.5, 4);
    case "cls":
      return bands(value, 0.1, 0.25);
    case "tbt":
      return bands(value, 200, 600);
    default:
      return null;
  }
}

export function lightClass(color: LightColor | null): string {
  return color === "g"
    ? "bg-green"
    : color === "y"
      ? "bg-amber"
      : color === "r"
        ? "bg-red"
        : "bg-grey-series";
}
