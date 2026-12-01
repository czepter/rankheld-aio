import { describe, expect, it } from "vitest";

import {
  normalizePageGroupRules,
  pageGroupBodySchema,
} from "../page-group-rule-input";
import { PAGE_GROUP_EXPRESSION_MODE } from "~~/shared/utils/page-group-match";

describe("page group rule input", () => {
  it("accepts URL and title rules with supported modes", () => {
    const result = pageGroupBodySchema.safeParse({
      name: "Blog",
      rules: [
        { field: "url", mode: "contains", term: "/blog/" },
        { field: "title", mode: "starts_with", term: "Guide" },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("rejects invalid fields and modes", () => {
    expect(
      pageGroupBodySchema.safeParse({
        name: "Invalid",
        rules: [{ field: "canonical", mode: "contains", term: "x" }],
      }).success,
    ).toBe(false);

    expect(
      pageGroupBodySchema.safeParse({
        name: "Invalid",
        rules: [{ field: "url", mode: "regex", term: "x" }],
      }).success,
    ).toBe(false);
  });

  it("serializes valid rules into one expression row", () => {
    const normalized = normalizePageGroupRules([
      { field: "url", mode: "contains", term: " /Blog/ " },
      {
        kind: "group",
        operator: "and",
        rules: [{ field: "title", mode: "contains", term: "Guide", not: true }],
      },
    ]);

    expect(normalized).toHaveLength(1);
    expect(normalized[0]?.mode).toBe(PAGE_GROUP_EXPRESSION_MODE);
    expect(normalized[0]?.field).toBe("url");

    const parsed = JSON.parse(normalized[0]!.term);
    expect(parsed).toMatchObject({
      kind: "group",
      operator: "or",
      rules: [
        {
          kind: "rule",
          field: "url",
          mode: "contains",
          term: "/Blog/",
          normalizedTerm: "/blog/",
        },
        {
          kind: "group",
          operator: "and",
          rules: [
            {
              kind: "rule",
              field: "title",
              mode: "contains",
              term: "Guide",
              normalizedTerm: "guide",
              not: true,
            },
          ],
        },
      ],
    });
  });

  it("drops duplicate normalized leaves", () => {
    const normalized = normalizePageGroupRules([
      { field: "url", mode: "contains", term: "/blog/" },
      { field: "url", mode: "contains", term: " /BLOG/ " },
      { field: "title", mode: "contains", term: "/blog/" },
    ]);

    const parsed = JSON.parse(normalized[0]!.term);
    expect(parsed.rules).toHaveLength(2);
  });

  it("keeps a rule or group that repeats in another branch", () => {
    const a = { field: "url", mode: "contains", term: "a" } as const;
    const b = { field: "url", mode: "contains", term: "b" } as const;
    const c = { field: "url", mode: "contains", term: "c" } as const;
    const inner = { kind: "group", operator: "or", rules: [a, c] } as const;

    const [row] = normalizePageGroupRules([
      { kind: "group", operator: "and", rules: [a, b] },
      {
        kind: "group",
        operator: "and",
        rules: [a, c, { ...inner, rules: [a, c] }],
      },
      {
        kind: "group",
        operator: "and",
        rules: [b, { ...inner, rules: [a, c] }],
      },
    ]);

    const terms = (node: { term?: string; rules?: unknown[] }): unknown =>
      node.rules ? node.rules.map((child) => terms(child as never)) : node.term;
    expect(terms(JSON.parse(row!.term))).toEqual([
      ["a", "b"],
      ["a", "c", ["a", "c"]],
      ["b", ["a", "c"]],
    ]);
  });

  it("drops a rule or group that repeats among its siblings", () => {
    const a = { field: "url", mode: "contains", term: "a" } as const;
    const twice = () => ({
      kind: "group" as const,
      operator: "and" as const,
      rules: [a, { ...a, term: " A " }],
    });

    const [row] = normalizePageGroupRules([twice(), twice()]);

    const parsed = JSON.parse(row!.term);
    expect(parsed.rules).toHaveLength(1);
    expect(parsed.rules[0].rules).toHaveLength(1);
  });

  it("returns no storage rows when all rules normalize to empty terms", () => {
    expect(
      normalizePageGroupRules([{ field: "url", mode: "contains", term: " " }]),
    ).toEqual([]);
  });
});
