import { describe, expect, it } from "vitest";
import type {
  RecommendationCard,
  RecommendationRule,
  RecommendationStep,
} from "~~/shared/types/recommendations";
import {
  cardProgress,
  cardSummary,
  effectDirection,
  effectProgressPct,
  nextCheckKey,
  pagePath,
  possibleClicksLabel,
  ruleHasSentence,
  ruleParams,
  formatDayMonth,
  formatDayMonthTime,
  stepParams,
  stepVariant,
} from "./recommendations";

const step = (
  key: RecommendationStep["key"],
  status: "open" | "done",
  params: RecommendationStep["params"] = {},
): RecommendationStep => ({
  key,
  source: "audit",
  status,
  params,
  suggestions: [],
  doneAt: status === "done" ? "2026-12-06" : null,
  nextCheck: null,
});

const query = (position: number, name = "q") => ({
  query: name,
  keywordQueryId: null,
  kind: "reach" as const,
  impressions: 10,
  clicks: 0,
  position,
  change: null,
  possibleClicks: 1,
});

const card = (
  overrides: Partial<RecommendationCard> = {},
): RecommendationCard => ({
  id: "c1",
  pageUrl: "https://example.com/a/",
  pageId: null,
  possibleClicks: 12,
  basis: "reach",
  signals: {
    gsc: { queries: [query(16.5)], clicks: 1, impressions: 99, ctr: 0.8 },
    serp: { status: "untracked", keyword: "hochzeitsfotograf jena" },
    audit: {
      status: "ok",
      runCuid: "r",
      runDate: "2026-12-07",
      titleLength: 72,
      inboundLinks: 3,
      siteMedianInboundLinks: 11,
      wordCount: 640,
    },
    cwv: {
      status: "ok",
      measuredAt: "2026-12-07",
      lcp: { value: 4.1, status: "poor" },
      inp: null,
      cls: null,
    },
  },
  steps: [step("shorten-title", "open"), step("track-top-query", "done")],
  ...overrides,
});

describe("cardProgress", () => {
  it("counts done steps and gives a percentage", () => {
    expect(cardProgress(card())).toEqual({ done: 1, total: 2, pct: 50 });
  });

  it("is zero for a card without steps", () => {
    expect(cardProgress({ steps: [] })).toEqual({ done: 0, total: 0, pct: 0 });
  });
});

describe("cardSummary", () => {
  it("names the one query with its position", () => {
    expect(cardSummary(card()).queries).toEqual({
      key: "single",
      params: { query: "q", position: 16.5 },
    });
  });

  it("gives the position range of several queries, widened to whole ranks", () => {
    const many = card();
    many.signals.gsc.queries = [query(16.2, "a"), query(17.4, "b")];

    expect(cardSummary(many).queries).toEqual({
      key: "range",
      params: { count: 2, min: 16, max: 18 },
    });
  });

  it("lists only open steps as problems, at most the limit", () => {
    const busy = card({
      steps: [
        step("shorten-title", "open"),
        step("fix-lcp", "open"),
        step("expand-content", "open"),
        step("add-alt-texts", "open"),
        step("track-top-query", "done"),
      ],
    });

    expect(cardSummary(busy).problems).toEqual([
      "shorten-title",
      "fix-lcp",
      "expand-content",
    ]);
    expect(cardSummary(card()).problems).toEqual(["shorten-title"]);
  });
});

describe("possibleClicksLabel", () => {
  it("rounds to whole clicks and shows less than one as < 1", () => {
    expect(possibleClicksLabel(11.6, "de")).toBe("12");
    expect(possibleClicksLabel(0.4, "de")).toBe("< 1");
    expect(possibleClicksLabel(1234, "de")).toBe("1.234");
    expect(possibleClicksLabel(1234, "en")).toBe("1,234");
  });
});

describe("stepParams", () => {
  it("fills what the signals carry, formatted for the locale", () => {
    const params = stepParams(
      step("more-internal-links", "open"),
      card(),
      "de",
    );

    expect(params).toMatchObject({
      keyword: "hochzeitsfotograf jena",
      query: "q",
      length: 72,
      links: 3,
      median: "11",
      words: "640",
    });
  });

  it("reads the metric of the step from the Core Web Vitals", () => {
    expect(stepParams(step("fix-lcp", "open"), card(), "de").value).toBe("4,1");
    expect(stepParams(step("fix-lcp", "open"), card(), "en").value).toBe("4.1");
  });

  it("lets the server's params win", () => {
    expect(
      stepParams(step("add-alt-texts", "open", { count: 14 }), card(), "de")
        .count,
    ).toBe("14");
  });

  it("keeps the localized CWV value over the server's raw number", () => {
    const lcp = step("fix-lcp", "open", { value: 4.123, status: "poor" });
    expect(stepParams(lcp, card(), "de").value).toBe("4,1");
  });
});

describe("stepVariant", () => {
  it("uses the bare text when a value is missing", () => {
    expect(stepVariant("add-alt-texts", {})).toEqual({
      title: "titleBare",
      detail: "detail",
    });
    expect(stepVariant("add-alt-texts", { count: 3 }).title).toBe("title");
    expect(stepVariant("query-in-title", { query: "x" }).detail).toBe(
      "detailBare",
    );
    expect(stepVariant("expand-content", { words: "310" }).detail).toBe(
      "detail",
    );
    expect(stepVariant("shorten-title", {})).toEqual({
      title: "title",
      detail: "detail",
    });
  });
});

describe("nextCheckKey", () => {
  it("separates a dated check from an undated one", () => {
    expect(nextCheckKey(null)).toBeNull();
    expect(nextCheckKey({ kind: "audit", date: null })).toBe("audit");
    expect(nextCheckKey({ kind: "audit", date: "2026-12-14" })).toBe(
      "auditDated",
    );
  });
});

describe("dates and paths", () => {
  it("keeps a date-only value on its day", () => {
    expect(formatDayMonth("2026-12-06", "de")).toBe("06.12.");
  });

  it("formats a timestamp in Berlin time", () => {
    expect(formatDayMonthTime("2026-12-10T05:50:00Z", "de")).toBe(
      "10.12., 06:50",
    );
  });

  it("shows a page URL as its path", () => {
    expect(pagePath("https://example.com/a/b/?x=1")).toBe("/a/b/?x=1");
    expect(pagePath("https://example.com")).toBe("/");
    expect(pagePath("not a url")).toBe("not a url");
  });
});

describe("rules", () => {
  const rule = (params: RecommendationRule["params"]): RecommendationRule => ({
    key: "fix-http-errors",
    section: "fix",
    source: "onpage",
    count: 2,
    clicksAtStake: 41,
    params,
    path: "/onpage/pages?problem=httpError",
  });

  it("shows the sentence only when every value it needs is there", () => {
    expect(ruleHasSentence(rule({ url: "https://e.com/a/", clicks: 38 }))).toBe(
      true,
    );
    expect(ruleHasSentence(rule({ url: "https://e.com/a/" }))).toBe(false);
  });

  it("prints URLs as paths and numbers in the locale", () => {
    expect(
      ruleParams(rule({ url: "https://e.com/a/", clicks: 1234 }), "de"),
    ).toEqual({ url: "/a/", clicks: "1.234" });
  });
});

describe("effect", () => {
  it("caps the measuring bar at 28 days", () => {
    expect(effectProgressPct(13)).toBe(46);
    expect(effectProgressPct(40)).toBe(100);
    expect(effectProgressPct(-1)).toBe(0);
  });

  it("reads a lower position number as better", () => {
    expect(
      effectDirection(
        { clicks: 2, impressions: 5, position: 17.4 },
        { clicks: 3, impressions: 5, position: 16 },
      ),
    ).toEqual({ clicks: "up", position: "up" });
    expect(
      effectDirection(
        { clicks: 3, impressions: 5, position: null },
        { clicks: 3, impressions: 5, position: 2 },
      ),
    ).toEqual({ clicks: "flat", position: "flat" });
  });
});
