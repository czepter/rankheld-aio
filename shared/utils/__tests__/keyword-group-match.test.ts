import { describe, expect, it } from "vitest";

import { normalizeProjectKeywordQuery } from "../keyword-query-normalize";
import {
  KEYWORD_GROUP_RULE_MODES,
  buildKeywordGroupRule,
  filterQueriesByRules,
  isKeywordGroupRuleMode,
  queryMatchesRule,
  queryMatchesRules,
  type KeywordGroupRule,
} from "../keyword-group-match";

const rule = (
  mode: KeywordGroupRule["mode"],
  term: string,
): KeywordGroupRule => ({
  mode,
  normalizedTerm: normalizeProjectKeywordQuery(term),
});

describe("isKeywordGroupRuleMode", () => {
  it("accepts the four known modes and rejects others", () => {
    for (const mode of KEYWORD_GROUP_RULE_MODES) {
      expect(isKeywordGroupRuleMode(mode)).toBe(true);
    }
    expect(isKeywordGroupRuleMode("regex")).toBe(false);
    expect(isKeywordGroupRuleMode("")).toBe(false);
    expect(isKeywordGroupRuleMode(null)).toBe(false);
    expect(isKeywordGroupRuleMode(undefined)).toBe(false);
  });
});

describe("queryMatchesRule", () => {
  it("matches `contains` anywhere in the query", () => {
    expect(
      queryMatchesRule(
        "hochzeitsfotograf berlin",
        rule("contains", "hochzeitsfotograf"),
      ),
    ).toBe(true);
    expect(
      queryMatchesRule(
        "günstiger hochzeitsfotograf",
        rule("contains", "hochzeitsfotograf"),
      ),
    ).toBe(true);
    expect(
      queryMatchesRule(
        "fotograf berlin",
        rule("contains", "hochzeitsfotograf"),
      ),
    ).toBe(false);
  });

  it("matches `starts_with` only at the front", () => {
    expect(
      queryMatchesRule(
        "hochzeitsfotograf berlin",
        rule("starts_with", "hochzeit"),
      ),
    ).toBe(true);
    expect(
      queryMatchesRule(
        "günstiger hochzeitsfotograf",
        rule("starts_with", "hochzeit"),
      ),
    ).toBe(false);
  });

  it("matches `ends_with` only at the end", () => {
    expect(
      queryMatchesRule("günstiger fotograf", rule("ends_with", "fotograf")),
    ).toBe(true);
    expect(
      queryMatchesRule("fotograf berlin", rule("ends_with", "fotograf")),
    ).toBe(false);
  });

  it("matches `exact` only on the whole normalized query (manual link)", () => {
    expect(
      queryMatchesRule(
        "hochzeitsfotograf berlin",
        rule("exact", "hochzeitsfotograf berlin"),
      ),
    ).toBe(true);
    expect(
      queryMatchesRule(
        "hochzeitsfotograf berlin",
        rule("exact", "hochzeitsfotograf"),
      ),
    ).toBe(false);
  });

  it("is case- and whitespace-insensitive via normalization", () => {
    // The query side must be normalized by the caller; here both sides go
    // through the same normalizer so a rule typed with odd casing/spacing matches.
    const messy = normalizeProjectKeywordQuery("  Laufschuhe   HERREN ");
    expect(messy).toBe("laufschuhe herren");
    expect(queryMatchesRule(messy, rule("contains", "  LAUFSCHUHE "))).toBe(
      true,
    );
    expect(queryMatchesRule(messy, rule("exact", "Laufschuhe Herren"))).toBe(
      true,
    );
  });

  it("never matches when the term is empty", () => {
    expect(
      queryMatchesRule("anything", { mode: "contains", normalizedTerm: "" }),
    ).toBe(false);
    expect(queryMatchesRule("", { mode: "exact", normalizedTerm: "" })).toBe(
      false,
    );
  });
});

describe("queryMatchesRules (OR membership)", () => {
  it("matches if any rule matches", () => {
    const rules = [rule("contains", "hochzeit"), rule("ends_with", "fotograf")];
    expect(queryMatchesRules("günstiger fotograf", rules)).toBe(true); // via ends_with
    expect(queryMatchesRules("hochzeit location", rules)).toBe(true); // via contains
  });

  it("does not match when no rule matches", () => {
    const rules = [rule("contains", "hochzeit"), rule("ends_with", "fotograf")];
    expect(queryMatchesRules("seo agentur", rules)).toBe(false);
  });

  it("returns false for an empty rule set (a group with no rules matches nothing)", () => {
    expect(queryMatchesRules("hochzeitsfotograf", [])).toBe(false);
  });
});

describe("filterQueriesByRules", () => {
  const queries = [
    "hochzeitsfotograf berlin",
    "hochzeitsfotograf hamburg",
    "günstiger hochzeitsfotograf",
    "fotograf berlin",
    "seo agentur",
  ].map((q) => ({
    query: q,
    normalizedQuery: normalizeProjectKeywordQuery(q),
  }));

  it("returns only matching queries, preserving order", () => {
    const { matched, capped } = filterQueriesByRules(queries, [
      rule("contains", "hochzeitsfotograf"),
    ]);
    expect(matched.map((m) => m.query)).toEqual([
      "hochzeitsfotograf berlin",
      "hochzeitsfotograf hamburg",
      "günstiger hochzeitsfotograf",
    ]);
    expect(capped).toBe(false);
  });

  it("returns an empty result for no rules", () => {
    expect(filterQueriesByRules(queries, [])).toEqual({
      matched: [],
      capped: false,
    });
  });

  it("caps the matched set and flags capped=true when more would match", () => {
    const { matched, capped } = filterQueriesByRules(
      queries,
      [rule("contains", "hochzeitsfotograf")],
      2,
    );
    expect(matched).toHaveLength(2);
    expect(capped).toBe(true);
  });

  it("does not flag capped when the match count equals the cap exactly", () => {
    const { matched, capped } = filterQueriesByRules(
      queries,
      [rule("ends_with", "berlin")],
      2,
    );
    expect(matched.map((m) => m.query)).toEqual([
      "hochzeitsfotograf berlin",
      "fotograf berlin",
    ]);
    expect(capped).toBe(false);
  });
});

describe("buildKeywordGroupRule", () => {
  it("normalizes the term once", () => {
    expect(buildKeywordGroupRule("contains", "  Hochzeits Fotograf ")).toEqual({
      mode: "contains",
      normalizedTerm: "hochzeits fotograf",
    });
  });
});
