import { describe, expect, it } from "vitest";

import { normalizeKeywordGroupRules } from "../keyword-group-rule-input";
import { KEYWORD_GROUP_EXPRESSION_MODE } from "~~/shared/utils/keyword-group-match";
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";

const leaf = (term: string, not?: boolean): KeywordGroupRuleInput => ({
  mode: "contains",
  term,
  ...(not === undefined ? {} : { not }),
});
const group = (
  operator: "and" | "or",
  rules: KeywordGroupRuleInput[],
  not?: true,
): KeywordGroupRuleInput => ({
  kind: "group",
  operator,
  rules,
  ...(not ? { not } : {}),
});

type Shape = string | { operator: string; not?: boolean; rules: Shape[] };
type Stored = {
  kind: "rule" | "group";
  mode?: string;
  term?: string;
  operator?: string;
  not?: boolean;
  rules?: Stored[];
};
const shape = (node: Stored): Shape =>
  node.kind === "rule"
    ? `${node.not ? "!" : ""}${node.mode}:${node.term}`
    : {
        operator: node.operator!,
        ...(node.not ? { not: true } : {}),
        rules: node.rules!.map(shape),
      };
/** The children of the "or" group that storing puts around the rules. */
const storedRules = (rules: KeywordGroupRuleInput[]) => {
  const rows = normalizeKeywordGroupRules(rules);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.mode).toBe(KEYWORD_GROUP_EXPRESSION_MODE);
  return (JSON.parse(rows[0]!.term) as Stored).rules!.map(shape);
};

describe("keyword group rule normalisation", () => {
  it("keeps a rule that repeats in another branch", () => {
    expect(
      storedRules([
        group("and", [leaf("a"), leaf("b")]),
        group("and", [leaf("a"), leaf("c")]),
      ]),
    ).toEqual([
      { operator: "and", rules: ["contains:a", "contains:b"] },
      { operator: "and", rules: ["contains:a", "contains:c"] },
    ]);
  });

  it("keeps repeats at deeper levels, groups included", () => {
    const inner = () => group("or", [leaf("a"), leaf("b")]);

    expect(
      storedRules([
        leaf("a"),
        group("and", [inner(), leaf("c")]),
        group("and", [leaf("d"), group("and", [inner(), leaf("a")])]),
      ]),
    ).toEqual([
      "contains:a",
      {
        operator: "and",
        rules: [
          { operator: "or", rules: ["contains:a", "contains:b"] },
          "contains:c",
        ],
      },
      {
        operator: "and",
        rules: [
          "contains:d",
          {
            operator: "and",
            rules: [
              { operator: "or", rules: ["contains:a", "contains:b"] },
              "contains:a",
            ],
          },
        ],
      },
    ]);
  });

  it("keeps a leaf that negated groups share", () => {
    expect(
      storedRules([
        group("and", [leaf("a"), leaf("b")], true),
        group("or", [leaf("a"), leaf("c")], true),
      ]),
    ).toEqual([
      { operator: "and", not: true, rules: ["contains:a", "contains:b"] },
      { operator: "or", not: true, rules: ["contains:a", "contains:c"] },
    ]);
  });

  it("removes identical siblings, leaves and groups", () => {
    expect(
      storedRules([
        leaf("a"),
        leaf("A "),
        group("and", [leaf("b"), leaf("c"), leaf("b")]),
        group("and", [leaf("b"), leaf("c")]),
      ]),
    ).toEqual([
      "contains:a",
      { operator: "and", rules: ["contains:b", "contains:c"] },
    ]);
  });

  it("keeps the same term with a different not or mode", () => {
    expect(
      storedRules([
        leaf("a"),
        leaf("a", true),
        { mode: "exact", term: "a" },
        group("and", [leaf("b"), leaf("c")]),
        group("and", [leaf("b"), leaf("c")], true),
      ]),
    ).toEqual([
      "contains:a",
      "!contains:a",
      "exact:a",
      { operator: "and", rules: ["contains:b", "contains:c"] },
      { operator: "and", not: true, rules: ["contains:b", "contains:c"] },
    ]);
  });
});
