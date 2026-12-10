import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

/** Search queries nobody assigned a target page to. */
export function tidyQueriesWithoutTarget(facts: RuleFacts): RuleOutput {
  const found = facts.queriesWithoutTarget;
  if (found.count <= 0) return null;

  return {
    key: "tidy-queries-without-target",
    source: "gsc",
    count: found.count,
    clicksAtStake: null,
    params: { query: found.example ?? "" },
    path: "/search-console/queries",
  };
}
