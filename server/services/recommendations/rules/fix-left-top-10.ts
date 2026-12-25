import type { RuleFacts } from "./facts";
import type { RuleOutput } from "../types";

type RankState = RuleFacts["rankStates"][number];

/**
 * Tracked keywords in the top 10 at the previous measurement and not now.
 *
 * A keyword missing from its newest complete list is past the depth that list
 * was checked to (RANKH-134): "30+" for a list checked to 30, never a fixed
 * "100+". That is the keyword's own checked depth where its measurement has
 * one, otherwise the depth the account measures at.
 */
export function fixLeftTop10(facts: RuleFacts): RuleOutput {
  const depthOf = (state: RankState) =>
    state.checkedDepth ?? facts.measurementDepth;
  /* Missing from the list sorts as one place past its end. */
  const fallTo = (state: RankState) => state.rank ?? depthOf(state) + 1;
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
        fallTo(b) - b.previousRank! - (fallTo(a) - a.previousRank!) ||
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
      to: example.rank ?? `${depthOf(example)}+`,
    },
    path: "/serp-tracking/keywords?view=leftTop10",
  };
}
