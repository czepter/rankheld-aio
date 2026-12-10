import type { RecommendationStepKey } from "~~/shared/types/recommendations";

import type { StepDefinition } from "../types";

/**
 * Open while the latest mobile value of the metric is poor or needs
 * improvement. `null` without a run or a value for the metric.
 */
export function cwvStep(
  key: RecommendationStepKey,
  metric: "lcp" | "inp" | "cls",
): StepDefinition {
  return {
    key,
    source: "cwv",
    evaluate: (facts) => {
      if (facts.cwv.status !== "ok") return null;

      const reading = facts.cwv[metric];
      if (!reading) return null;

      return {
        applies: reading.status !== "good",
        params: { value: reading.value, status: reading.status },
        suggestions: [],
        nextCheck: { kind: "lighthouse", date: null },
        evidenceDate: facts.cwv.measuredAt.slice(0, 10),
      };
    },
  };
}
