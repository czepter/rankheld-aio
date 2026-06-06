import { describe, expect, it } from "vitest";

import {
  buildKeywordGroupSuggestions,
  type SuggestionInputQuery,
} from "../keyword-group-suggestions";
import type { KeywordGroupRule } from "../keyword-group-match";

const query = (
  normalizedQuery: string,
  clicks: number,
  impressions: number,
): SuggestionInputQuery => ({ normalizedQuery, clicks, impressions });

const baseQueries = [
  query("hochzeitsfotograf berlin", 100, 1000),
  query("hochzeitsfotograf hamburg", 50, 500),
  query("fotograf berlin", 10, 100),
  query("der fotograf preise", 5, 50),
];

describe("buildKeywordGroupSuggestions", () => {
  it("counts unigrams across queries and ranks by clicks", () => {
    const suggestions = buildKeywordGroupSuggestions({ queries: baseQueries });

    expect(suggestions.map((s) => s.term)).toEqual([
      "hochzeitsfotograf",
      "berlin",
      "fotograf",
    ]);
    expect(suggestions[0]).toEqual({
      term: "hochzeitsfotograf",
      matchedQueryCount: 2,
      clicks: 150,
      impressions: 1500,
    });
  });

  it("drops terms below minQueryCount (single-occurrence terms and bigrams)", () => {
    const terms = buildKeywordGroupSuggestions({ queries: baseQueries }).map(
      (s) => s.term,
    );
    expect(terms).not.toContain("hamburg");
    expect(terms).not.toContain("preise");
    expect(terms).not.toContain("hochzeitsfotograf berlin");
  });

  it("excludes stop words", () => {
    const terms = buildKeywordGroupSuggestions({ queries: baseQueries }).map(
      (s) => s.term,
    );
    expect(terms).not.toContain("der");
  });

  it("excludes terms already covered by an existing rule", () => {
    const existingRules: KeywordGroupRule[] = [
      { mode: "contains", normalizedTerm: "hochzeitsfotograf" },
    ];
    const terms = buildKeywordGroupSuggestions({
      queries: baseQueries,
      existingRules,
    }).map((s) => s.term);

    expect(terms).not.toContain("hochzeitsfotograf");
    expect(terms).toContain("berlin");
  });

  it("ranks by clicks, accumulating across queries", () => {
    const suggestions = buildKeywordGroupSuggestions({
      queries: [
        query("alpha one", 10, 10),
        query("alpha two", 10, 10),
        query("alpha three", 0, 10),
        query("beta one", 20, 10),
      ],
      minQueryCount: 2,
    });
    // "alpha": count 3, clicks 20. "one": count 2, clicks 30. "beta": count 1 (dropped).
    // "one" has more clicks → ranks first; "alpha" second.
    expect(suggestions[0]!.term).toBe("one");
    expect(
      suggestions.find((s) => s.term === "alpha")?.matchedQueryCount,
    ).toBe(3);
  });

  it("respects the limit", () => {
    const suggestions = buildKeywordGroupSuggestions({
      queries: baseQueries,
      limit: 1,
    });
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]!.term).toBe("hochzeitsfotograf");
  });
});
