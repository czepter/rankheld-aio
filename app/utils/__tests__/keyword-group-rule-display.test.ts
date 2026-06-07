import { describe, expect, it } from "vitest";

import { formatKeywordGroupRuleText } from "../keyword-group-rule-display";
import type { KeywordGroupRuleNodeDto } from "~~/shared/types/keyword-groups";

describe("formatKeywordGroupRuleText", () => {
  it("renders nested rule groups as readable text without technical block labels", () => {
    const ruleTree: KeywordGroupRuleNodeDto[] = [
      {
        kind: "group",
        id: "root",
        operator: "or",
        rules: [
          {
            kind: "group",
            id: "nested",
            operator: "and",
            rules: [
              {
                id: "jena",
                mode: "contains",
                term: "jena",
              },
              {
                id: "hochzeit",
                mode: "contains",
                term: "hochzeit",
              },
            ],
          },
        ],
      },
    ];

    expect(formatKeywordGroupRuleText(ruleTree, [])).toBe(
      "enthält jena und enthält hochzeit",
    );
  });

  it("keeps necessary grouping when mixed operators would be ambiguous", () => {
    const ruleTree: KeywordGroupRuleNodeDto[] = [
      {
        kind: "group",
        id: "root",
        operator: "or",
        rules: [
          {
            id: "jena",
            mode: "contains",
            term: "jena",
          },
          {
            kind: "group",
            id: "nested",
            operator: "and",
            rules: [
              {
                id: "berlin",
                mode: "starts_with",
                term: "berlin",
              },
              {
                id: "hochzeit",
                mode: "contains",
                term: "hochzeit",
              },
            ],
          },
        ],
      },
    ];

    expect(formatKeywordGroupRuleText(ruleTree, [])).toBe(
      "enthält jena oder (beginnt mit berlin und enthält hochzeit)",
    );
  });

  it("falls back to legacy rules and renders negation in natural German", () => {
    expect(
      formatKeywordGroupRuleText(
        [],
        [
          {
            id: "legacy",
            mode: "contains",
            term: "intern",
            not: true,
          },
        ],
      ),
    ).toBe("enthält nicht intern");
  });
});
