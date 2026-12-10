import type { StepDefinition } from "../types";

/** The query with the most to gain is not tracked yet. */
export const trackTopQuery: StepDefinition = {
  key: "track-top-query",
  source: "serp",
  evaluate: (facts) => {
    if (!facts.topQuery || !facts.serp) return null;

    return {
      applies: facts.serp.status === "untracked",
      params: { query: facts.topQuery },
      suggestions: [],
      nextCheck: { kind: "now", date: null },
      evidenceDate: facts.today,
    };
  },
};
