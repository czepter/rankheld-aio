import { describe, expect, it } from "vitest";

import {
  PAGE_GROUP_MATCH_CAP,
  buildPageGroupRule,
  filterPagesByRuleNodes,
  isPageGroupRuleField,
  isPageGroupRuleMode,
  normalizePageGroupText,
  pageMatchesRuleNode,
  type PageGroupMatchCandidate,
  type PageGroupRuleTreeNode,
} from "../page-group-match";

const page = (
  url: string,
  title?: string | null,
): PageGroupMatchCandidate => ({
  id: url,
  url,
  title,
});

describe("page group match helpers", () => {
  it("validates known fields and modes", () => {
    expect(isPageGroupRuleField("url")).toBe(true);
    expect(isPageGroupRuleField("title")).toBe(true);
    expect(isPageGroupRuleField("canonical")).toBe(false);

    expect(isPageGroupRuleMode("contains")).toBe(true);
    expect(isPageGroupRuleMode("starts_with")).toBe(true);
    expect(isPageGroupRuleMode("ends_with")).toBe(true);
    expect(isPageGroupRuleMode("exact")).toBe(true);
    expect(isPageGroupRuleMode("regex")).toBe(false);
  });

  it("normalizes text consistently for URLs and titles", () => {
    expect(normalizePageGroupText("  HTTPS://Example.COM/Blog   Post  ")).toBe(
      "https://example.com/blog post",
    );
  });

  it("matches URL and title rules against canonical page fields", () => {
    const candidate = page(
      "https://example.com/blog/cameras/",
      "Camera Buying Guide",
    );

    expect(
      pageMatchesRuleNode(candidate, {
        kind: "rule",
        field: "url",
        mode: "starts_with",
        term: "/blog",
        normalizedTerm: normalizePageGroupText("https://example.com/blog"),
      }),
    ).toBe(true);

    expect(
      pageMatchesRuleNode(candidate, {
        kind: "rule",
        field: "title",
        mode: "contains",
        term: "buying",
        normalizedTerm: normalizePageGroupText("buying"),
      }),
    ).toBe(true);
  });

  it("does not match missing titles or empty terms", () => {
    const candidate = page("https://example.com/blog/cameras/", null);

    expect(
      pageMatchesRuleNode(candidate, {
        kind: "rule",
        field: "title",
        mode: "contains",
        term: "camera",
        normalizedTerm: normalizePageGroupText("camera"),
      }),
    ).toBe(false);

    expect(
      pageMatchesRuleNode(candidate, {
        kind: "rule",
        field: "url",
        mode: "contains",
        term: "",
        normalizedTerm: "",
      }),
    ).toBe(false);
  });

  it("supports AND, OR, and NOT rule trees", () => {
    const candidate = page(
      "https://example.com/blog/cameras/",
      "Camera Buying Guide",
    );
    const tree: PageGroupRuleTreeNode = {
      kind: "group",
      operator: "and",
      rules: [
        buildPageGroupRule("url", "contains", "/blog"),
        {
          kind: "group",
          operator: "or",
          rules: [
            buildPageGroupRule("title", "exact", "Camera Buying Guide"),
            buildPageGroupRule("title", "contains", "lenses"),
          ],
        },
        {
          ...buildPageGroupRule("url", "contains", "/shop"),
          not: true,
        },
      ],
    };

    expect(pageMatchesRuleNode(candidate, tree)).toBe(true);
  });

  it("filters matching pages and reports when the result is capped", () => {
    const pages = Array.from({ length: PAGE_GROUP_MATCH_CAP + 1 }, (_, index) =>
      page(`https://example.com/blog/${index}/`, `Post ${index}`),
    );

    const result = filterPagesByRuleNodes(pages, [
      buildPageGroupRule("url", "contains", "/blog/"),
    ]);

    expect(result.matched).toHaveLength(PAGE_GROUP_MATCH_CAP);
    expect(result.capped).toBe(true);
  });
});
