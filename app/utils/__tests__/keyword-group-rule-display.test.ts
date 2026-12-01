import { describe, expect, it } from "vitest";

import { formatKeywordGroupRuleText } from "../keyword-group-rule-display";
import { serpGroupRuleTree } from "../serp-group-rule-tree";
import { englishT, germanT } from "../../test/locale-t";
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

    expect(formatKeywordGroupRuleText(germanT, ruleTree, [])).toBe(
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

    expect(formatKeywordGroupRuleText(germanT, ruleTree, [])).toBe(
      "enthält jena oder (beginnt mit berlin und enthält hochzeit)",
    );
  });

  it("falls back to legacy rules and renders negation in natural German", () => {
    expect(
      formatKeywordGroupRuleText(
        germanT,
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

  /* The SERP group list gets stored rows, where a tree is one JSON string. */
  const STORED = [
    {
      mode: "expr",
      term: JSON.stringify({
        kind: "group",
        operator: "or",
        rules: [
          {
            kind: "group",
            operator: "and",
            rules: [
              {
                kind: "rule",
                mode: "contains",
                term: "jena",
                normalizedTerm: "jena",
              },
              {
                kind: "group",
                operator: "or",
                not: true,
                rules: [
                  {
                    kind: "rule",
                    mode: "contains",
                    term: "preise",
                    normalizedTerm: "preise",
                  },
                  {
                    kind: "rule",
                    mode: "exact",
                    term: "kosten",
                    normalizedTerm: "kosten",
                    not: true,
                  },
                ],
              },
            ],
          },
          {
            kind: "rule",
            mode: "starts_with",
            term: "hochzeit",
            normalizedTerm: "hochzeit",
          },
        ],
      }),
    },
  ];

  it.each([
    [
      germanT,
      "(enthält jena und nicht (enthält preise oder ist nicht exakt kosten)) oder beginnt mit hochzeit",
    ],
    [
      englishT,
      "(contains jena and not (contains preise or is not exactly kosten)) or starts with hochzeit",
    ],
  ])("reads a stored SERP group's nested rules as a sentence", (t, text) => {
    expect(formatKeywordGroupRuleText(t, serpGroupRuleTree(STORED), [])).toBe(
      text,
    );
  });

  it("joins a SERP group's flat stored rows as alternatives", () => {
    expect(
      formatKeywordGroupRuleText(
        germanT,
        serpGroupRuleTree([
          { mode: "contains", term: "jena" },
          { mode: "ends_with", term: "weimar" },
        ]),
        [],
      ),
    ).toBe("enthält jena oder endet mit weimar");
  });
});
