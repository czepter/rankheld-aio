import { describe, expect, it } from "vitest";

import { problemFilter } from "~/utils/onpage-section";
import { keywordView } from "~/utils/serp-section";

import { evaluateRules, type RuleFacts } from "../rules";

const none = {
  count: 0,
  clicks: 0,
  clientErrors: 0,
  serverErrors: 0,
  exampleUrl: null,
  exampleClicks: null,
};

function facts(overrides: Partial<RuleFacts> = {}): RuleFacts {
  return {
    hasClicks: true,
    httpErrors: none,
    noindexWithTraffic: none,
    canonicalElsewhere: none,
    rankStates: [],
    measurementDepth: 100,
    auditCritical: null,
    notInSitemap: { count: 0, exampleUrl: null },
    queriesWithoutTarget: { count: 0, example: null },
    untrackedTopQueries: [],
    ...overrides,
  };
}

describe("evaluateRules", () => {
  it("returns nothing without data", () => {
    expect(evaluateRules(facts())).toEqual({ fix: [], tidy: [] });
  });

  it("links HTTP errors to the pages filter", () => {
    const both = evaluateRules(
      facts({
        httpErrors: {
          ...none,
          count: 3,
          clicks: 12,
          clientErrors: 2,
          serverErrors: 1,
          exampleUrl: "/a",
          exampleClicks: 9,
        },
      }),
    );
    expect(both.fix[0]).toMatchObject({
      key: "fix-http-errors",
      count: 3,
      clicksAtStake: 12,
      path: "/onpage/pages?problem=httpError",
    });

    const serverOnly = evaluateRules(
      facts({
        httpErrors: { ...none, count: 1, serverErrors: 1, exampleUrl: "/b" },
      }),
    );
    expect(serverOnly.fix[0]?.path).toBe("/onpage/pages?problem=httpError");
  });

  it("only links to problem filters the pages overview knows", () => {
    const result = evaluateRules(
      facts({
        httpErrors: { ...none, count: 1, clientErrors: 1, exampleUrl: "/a" },
        noindexWithTraffic: { ...none, count: 1, clicks: 3, exampleUrl: "/n" },
        canonicalElsewhere: { ...none, count: 1, clicks: 2, exampleUrl: "/c" },
        notInSitemap: { count: 1, exampleUrl: "/x" },
      }),
    );
    const filtered = [...result.fix, ...result.tidy].filter((rule) =>
      rule.path.includes("?problem="),
    );
    expect(filtered).toHaveLength(4);
    for (const rule of filtered) {
      const key = new URL(rule.path, "http://x").searchParams.get("problem");
      expect(problemFilter(key)).not.toBeNull();
    }
  });

  it("has no click figure without Search Console data and skips noindex", () => {
    const result = evaluateRules(
      facts({
        hasClicks: false,
        httpErrors: { ...none, count: 1, clientErrors: 1, exampleUrl: "/a" },
        noindexWithTraffic: { ...none, count: 2, clicks: 5, exampleUrl: "/n" },
      }),
    );
    expect(result.fix.map((rule) => rule.key)).toEqual(["fix-http-errors"]);
    expect(result.fix[0]?.clicksAtStake).toBeNull();
    // No "0 clicks": the key is absent, so the client hides the sentence.
    expect(result.fix[0]?.params).not.toHaveProperty("clicks");
  });

  it("does not report a tracked keyword whose newest measurement is unknown", () => {
    const result = evaluateRules(
      facts({
        rankStates: [
          {
            keyword: "k",
            measuredAt: null,
            rankKnown: true,
            rank: null,
            previousRank: 3,
          },
        ],
      }),
    );
    expect(result.fix).toEqual([]);
  });

  it("does not report a keyword whose current position is unknown", () => {
    const result = evaluateRules(
      facts({
        rankStates: [
          {
            keyword: "k",
            measuredAt: "2026-12-09",
            rank: null,
            previousRank: 4,
            rankKnown: false,
          },
        ],
      }),
    );
    expect(result.fix).toEqual([]);
  });

  it("reports noindex and canonical rows with their clicks", () => {
    const result = evaluateRules(
      facts({
        noindexWithTraffic: {
          ...none,
          count: 1,
          clicks: 40,
          exampleUrl: "/n",
          exampleClicks: 40,
        },
        canonicalElsewhere: {
          ...none,
          count: 2,
          clicks: 10,
          exampleUrl: "/c",
          exampleClicks: 6,
        },
      }),
    );
    expect(result.fix.map((rule) => [rule.key, rule.clicksAtStake])).toEqual([
      ["fix-noindex-with-traffic", 40],
      ["fix-canonical-elsewhere", 10],
    ]);
  });

  it("flags tracked keywords that left the top 10, deepest fall as example", () => {
    const result = evaluateRules(
      facts({
        rankStates: [
          {
            keyword: "stays",
            measuredAt: "2026-12-09",
            rankKnown: true,
            rank: 8,
            previousRank: 9,
          },
          {
            keyword: "slipped",
            measuredAt: "2026-12-09",
            rankKnown: true,
            rank: 12,
            previousRank: 10,
          },
          {
            keyword: "gone",
            measuredAt: "2026-12-09",
            rankKnown: true,
            rank: null,
            previousRank: 4,
          },
          {
            keyword: "boundary",
            measuredAt: "2026-12-09",
            rankKnown: true,
            rank: 10,
            previousRank: 11,
          },
          {
            keyword: "never measured",
            measuredAt: null,
            rankKnown: true,
            rank: null,
            previousRank: 3,
          },
        ],
      }),
    );
    expect(result.fix).toHaveLength(1);
    expect(result.fix[0]).toMatchObject({
      key: "fix-left-top-10",
      count: 2,
      clicksAtStake: null,
      params: { keyword: "gone", from: 4, to: "100+" },
    });
  });

  it("links keywords that left the top 10 to that view of the list", () => {
    const result = evaluateRules(
      facts({
        rankStates: [
          {
            keyword: "k",
            measuredAt: "2026-12-09",
            rankKnown: true,
            rank: 12,
            previousRank: 3,
          },
        ],
      }),
    );
    const path = result.fix[0]!.path;
    expect(path).toBe("/serp-tracking/keywords?view=leftTop10");
    expect(keywordView("leftTop10", 100)).not.toBeNull();
  });

  it("opens the track dialog with the untracked queries filled in", () => {
    const result = evaluateRules(
      facts({
        untrackedTopQueries: [
          { query: "big & loud", clicks: 30 },
          { query: "small", clicks: 10 },
        ],
      }),
    );
    const url = new URL(result.tidy[0]!.path, "http://x");
    expect(url.pathname).toBe("/serp-tracking/keywords");
    expect(url.searchParams.get("add")).toBe("1");
    expect(url.searchParams.getAll("keyword")).toEqual(["big & loud", "small"]);
  });

  it("links critical audit findings to the run", () => {
    const result = evaluateRules(
      facts({ auditCritical: { runCuid: "run1", count: 4 } }),
    );
    expect(result.fix[0]).toMatchObject({
      key: "fix-audit-critical",
      count: 4,
      path: "/onpage/audit/run1?tab=issues&severity=critical",
    });
    expect(
      evaluateRules(facts({ auditCritical: { runCuid: "r", count: 0 } })).fix,
    ).toEqual([]);
  });

  it("sorts rows by clicks at stake, rows without clicks last", () => {
    const result = evaluateRules(
      facts({
        httpErrors: { ...none, count: 1, clicks: 5, clientErrors: 1 },
        noindexWithTraffic: { ...none, count: 1, clicks: 50 },
        auditCritical: { runCuid: "r", count: 9 },
      }),
    );
    expect(result.fix.map((rule) => rule.key)).toEqual([
      "fix-noindex-with-traffic",
      "fix-http-errors",
      "fix-audit-critical",
    ]);
  });

  it("builds the tidy rows", () => {
    const result = evaluateRules(
      facts({
        notInSitemap: { count: 7, exampleUrl: "/x" },
        queriesWithoutTarget: { count: 3, example: "foo" },
        untrackedTopQueries: [
          { query: "big", clicks: 30 },
          { query: "small", clicks: 10 },
        ],
      }),
    );
    expect(
      result.tidy.map((rule) => [rule.key, rule.count, rule.clicksAtStake]),
    ).toEqual([
      ["tidy-untracked-top-queries", 2, 40],
      ["tidy-sitemap-missing", 7, null],
      ["tidy-queries-without-target", 3, null],
    ]);
    expect(result.tidy.every((rule) => rule.section === "tidy")).toBe(true);
  });
});
