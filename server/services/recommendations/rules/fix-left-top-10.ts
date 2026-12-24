import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

/** Tracked keywords in the top 10 at the previous measurement and not now. */
export function fixLeftTop10(facts: RuleFacts): RuleOutput {
  const left = facts.rankStates
    .filter(
      (state) =>
        state.measuredAt !== null &&
        state.previousRank !== null &&
        state.previousRank <= 10 &&
        state.rankKnown &&
        (state.rank === null || state.rank > 10),
    )
    // The deepest fall first: it is the example the sentence names.
    .sort(
      (a, b) =>
        (b.rank ?? 101) -
          b.previousRank! -
          ((a.rank ?? 101) - a.previousRank!) ||
        a.keyword.localeCompare(b.keyword),
    );

  const example = left[0];
  if (!example) return null;

  return {
    key: "fix-left-top-10",
    source: "serp",
    count: left.length,
    clicksAtStake: null,
    params: {
      keyword: example.keyword,
      from: example.previousRank!,
      to: example.rank ?? "100+",
    },
    path: "/serp-tracking/keywords?view=leftTop10",
  };
}
