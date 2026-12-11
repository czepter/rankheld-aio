import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

/** Of the 10 queries with the most clicks, those without SERP tracking. */
export function tidyUntrackedTopQueries(facts: RuleFacts): RuleOutput {
  const untracked = facts.untrackedTopQueries;
  const largest = untracked[0];
  if (!largest) return null;

  // The track dialog opens on these, ready to be confirmed.
  const query = new URLSearchParams({ add: "1" });
  for (const row of untracked) query.append("keyword", row.query);

  return {
    key: "tidy-untracked-top-queries",
    source: "gsc",
    count: untracked.length,
    clicksAtStake: untracked.reduce((sum, row) => sum + row.clicks, 0),
    params: { query: largest.query, clicks: largest.clicks },
    path: `/serp-tracking/keywords?${query}`,
  };
}
