import { describe, expect, it } from "vitest";
import {
  collapseRuleWrappers,
  countRuleRows,
  hasNestedRules,
  ruleRows,
  type RuleTreeInput,
} from "./rule-rows";

const rule = (term: string, not = false) => ({
  mode: "contains" as const,
  term,
  not,
});

describe("rule rows", () => {
  it("lists the outer group's rules with its operator", () => {
    expect(
      ruleRows([
        {
          kind: "group",
          operator: "and",
          rules: [rule("tracking"), rule("kostenlos", true)],
        },
      ]),
    ).toEqual([
      expect.objectContaining({ joiner: null, depth: 0, term: "tracking" }),
      expect.objectContaining({
        joiner: "and",
        depth: 0,
        term: "kostenlos",
        negated: true,
        field: "query",
      }),
    ]);
  });

  it("indents nested groups and keeps both operators", () => {
    const rows = ruleRows([
      {
        kind: "group",
        operator: "or",
        rules: [
          rule("a"),
          { kind: "group", operator: "and", rules: [rule("b"), rule("c")] },
        ],
      },
    ]);
    expect(rows.map((row) => [row.kind, row.joiner, row.depth])).toEqual([
      ["rule", null, 0],
      ["group", "or", 0],
      ["rule", null, 1],
      ["rule", "and", 1],
    ]);
    expect(countRuleRows(rows)).toBe(3);
  });

  it("keeps a negated bracket", () => {
    const rows = ruleRows([
      { kind: "group", operator: "or", not: true, rules: [rule("a")] },
    ]);
    expect(rows[0]).toMatchObject({ kind: "group", negated: true });
  });

  it("falls back to the flat rules, joined as alternatives", () => {
    const rows = ruleRows(
      [],
      [
        { field: "url", mode: "starts_with", term: "/blog" },
        { field: "title", mode: "exact", term: "Start" },
      ],
    );
    expect(rows.map((row) => row.joiner)).toEqual([null, "or"]);
    expect(rows[0]).toMatchObject({ field: "url" });
    expect(ruleRows([], [])).toEqual([]);
  });

  it("knows whether a tree needs the nested editor", () => {
    expect(
      hasNestedRules([{ kind: "group", operator: "or", rules: [rule("a")] }]),
    ).toBe(false);
    expect(
      hasNestedRules([
        {
          kind: "group",
          operator: "or",
          rules: [
            rule("c"),
            { kind: "group", operator: "and", rules: [rule("a")] },
          ],
        },
      ]),
    ).toBe(true);
    /* A negation around a group is a level of its own. */
    expect(
      hasNestedRules([
        {
          kind: "group",
          operator: "or",
          not: true,
          rules: [{ kind: "group", operator: "and", rules: [rule("a")] }],
        },
      ]),
    ).toBe(true);
  });
});

describe("wrapper groups left behind by saving", () => {
  const wrap = (node: RuleTreeInput): RuleTreeInput => ({
    kind: "group",
    operator: "or",
    rules: [node],
  });
  const flat: RuleTreeInput = {
    kind: "group",
    operator: "or",
    rules: [rule("a"), rule("b")],
  };

  it("reads a saved flat group as flat, however often it was wrapped", () => {
    for (const tree of [[wrap(flat)], [wrap(wrap(wrap(flat)))]]) {
      expect(ruleRows(tree)).toEqual(ruleRows([flat]));
      expect(ruleRows(tree).map((row) => row.kind)).toEqual(["rule", "rule"]);
      expect(hasNestedRules(tree)).toBe(false);
    }
  });

  it("collapses wrappers below the root too", () => {
    const tree: RuleTreeInput = {
      kind: "group",
      operator: "and",
      rules: [rule("c"), wrap(wrap(flat))],
    };
    expect(collapseRuleWrappers(tree)).toEqual({
      kind: "group",
      operator: "and",
      rules: [rule("c"), flat],
    });
  });

  it("never drops a negated group", () => {
    const negated: RuleTreeInput = { ...flat, not: true };
    const around: RuleTreeInput = {
      kind: "group",
      operator: "and",
      not: true,
      rules: [flat],
    };

    expect(collapseRuleWrappers(wrap(negated))).toEqual(negated);
    expect(collapseRuleWrappers(around)).toEqual(around);
    expect(ruleRows([wrap(negated)])[0]).toMatchObject({
      kind: "group",
      negated: true,
    });
  });

  it("leaves a group around a single rule and the input alone", () => {
    const single = wrap(rule("a"));
    const input = wrap(wrap(flat));
    const copy = structuredClone(input);

    expect(collapseRuleWrappers(single)).toEqual(single);
    collapseRuleWrappers(input);
    expect(input).toEqual(copy);
  });
});
