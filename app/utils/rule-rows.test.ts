import { describe, expect, it } from "vitest";
import { countRuleRows, hasNestedRules, ruleRows } from "./rule-rows";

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
          rules: [{ kind: "group", operator: "and", rules: [rule("a")] }],
        },
      ]),
    ).toBe(true);
  });
});
