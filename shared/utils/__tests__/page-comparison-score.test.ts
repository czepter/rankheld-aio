import { describe, expect, it } from "vitest";

import type { PageComparisonSignals } from "../../types/page-comparison";
import {
  goodMedian,
  lighthouseOf,
  perfectSignals,
  signalsOf,
  type DeepPartial,
} from "../__helpers__/page-comparison";
import {
  codePoints,
  computeScore,
  hasMeaningfulStructuredData,
  outlineOrderOk,
  SCORE_AREAS,
  SCORE_VERSION,
} from "../page-comparison-score";

const pointsOf = (
  score: ReturnType<typeof computeScore>,
  area: string,
  id: string,
) =>
  score.areas.find((a) => a.key === area)!.checks.find((c) => c.id === id)!
    .points;

const score = (
  over: DeepPartial<PageComparisonSignals>,
  lighthouse = lighthouseOf(goodMedian),
) => computeScore({ signals: signalsOf(over), lighthouse });

describe("formula", () => {
  it("has areas that add up to 100 and checks that add up to their area", () => {
    expect(SCORE_AREAS.reduce((total, a) => total + a.max, 0)).toBe(100);
    const result = computeScore({
      signals: perfectSignals,
      lighthouse: lighthouseOf(goodMedian),
    });
    for (const area of result.areas) {
      expect(area.checks.reduce((t, c) => t + c.max, 0)).toBe(area.max);
    }
  });

  it("gives a perfect page 100 and an empty page 0", () => {
    const perfect = computeScore({
      signals: perfectSignals,
      lighthouse: lighthouseOf(goodMedian),
    });
    expect(perfect).toMatchObject({
      total: 100,
      rawPoints: 100,
      max: 100,
      complete: true,
      version: SCORE_VERSION,
    });
    const empty = computeScore({
      signals: signalsOf(),
      lighthouse: lighthouseOf({
        performance: 0,
        accessibility: 0,
        bestPractices: 0,
        lcpSeconds: 9,
        cls: 1,
        tbtMs: 9000,
        ttfbMs: 9000,
      }),
    });
    expect(empty.total).toBe(0);
  });

  it("scales over the areas that exist when Lighthouse is missing", () => {
    for (const lighthouse of [null, lighthouseOf(null)]) {
      const result = computeScore({ signals: perfectSignals, lighthouse });
      expect(result).toMatchObject({
        total: 100,
        rawPoints: 85,
        max: 85,
        complete: false,
      });
      expect(result.areas.find((a) => a.key === "lighthouse")).toMatchObject({
        points: null,
        checks: [],
      });
    }
    const half = computeScore({
      signals: signalsOf({ search: { indexable: true } }),
      lighthouse: null,
    });
    expect(half.total).toBe(Math.round((3 / 85) * 100));
  });

  it("scores a null metric 0 for that check only", () => {
    const result = computeScore({
      signals: perfectSignals,
      lighthouse: lighthouseOf({ performance: null }),
    });
    expect(pointsOf(result, "lighthouse", "performance")).toBe(0);
    expect(pointsOf(result, "lighthouse", "lcp")).toBe(3);
  });
});

describe("content checks", () => {
  it.each([
    [1200, 7],
    [1199, 5],
    [800, 5],
    [799, 4],
    [500, 4],
    [499, 2],
    [300, 2],
    [299, 0],
  ])("wordCount %i gives %i", (mainWordCount, points) => {
    expect(
      pointsOf(score({ content: { mainWordCount } }), "content", "wordCount"),
    ).toBe(points);
  });

  it.each([
    ["exact", 4],
    ["all_words", 4],
    ["partial", 2],
    ["none", 0],
  ] as const)("keywordInH1 %s gives %i", (keywordInH1, points) => {
    expect(
      pointsOf(score({ content: { keywordInH1 } }), "content", "keywordInH1"),
    ).toBe(points);
  });

  it.each([
    [0.003, 3],
    [0.025, 3],
    [0.0029, 1],
    [0.0251, 1],
    [0.03, 1],
    [0.0301, 0],
    [0, 0],
  ])("density %f gives %i", (keywordDensity, points) => {
    expect(
      pointsOf(
        score({ content: { keywordDensity } }),
        "content",
        "keywordDensity",
      ),
    ).toBe(points);
  });

  it("scores images, questions, PAA, lists and videos", () => {
    const images = (n: number, missing: number) =>
      pointsOf(
        score({ content: { images: n, imagesMissingAlt: missing } }),
        "content",
        "images",
      );
    expect(images(0, 0)).toBe(0);
    expect(images(1, 0)).toBe(2);
    expect(images(1, 1)).toBe(1);
    expect(images(3, 0)).toBe(3);
    expect(images(3, 2)).toBe(2);
    expect(
      pointsOf(
        score({ content: { questionsAnswered: 9 } }),
        "content",
        "questions",
      ),
    ).toBe(4);
    expect(
      pointsOf(
        score({ content: { paa: { total: 0, matched: 0 } } }),
        "content",
        "paaHeadings",
      ),
    ).toBe(3);
    expect(
      pointsOf(
        score({ content: { paa: { total: 3, matched: 1 } } }),
        "content",
        "paaHeadings",
      ),
    ).toBe(1);
    expect(
      pointsOf(
        score({ content: { lists: 1, tables: 2 } }),
        "content",
        "listsTables",
      ),
    ).toBe(2);
    expect(
      pointsOf(score({ content: { lists: 1 } }), "content", "listsTables"),
    ).toBe(1);
    expect(
      pointsOf(score({ content: { videos: 1 } }), "content", "videos"),
    ).toBe(1);
  });
});

describe("search checks", () => {
  it("scores title match and length by code point", () => {
    expect(
      pointsOf(
        score({ search: { title: "x".repeat(30), titleMatch: "all_words" } }),
        "search",
        "titleKeyword",
      ),
    ).toBe(4);
    expect(
      pointsOf(
        score({ search: { titleMatch: "exact" } }),
        "search",
        "titleKeyword",
      ),
    ).toBe(0);
    const len = (title: string) =>
      pointsOf(score({ search: { title } }), "search", "titleLength");
    expect(len("x".repeat(30))).toBe(2);
    expect(len("x".repeat(60))).toBe(2);
    expect(len("x".repeat(61))).toBe(1);
    expect(len("x".repeat(70))).toBe(1);
    expect(len("x".repeat(71))).toBe(0);
    expect(len("x".repeat(20))).toBe(1);
    expect(len("x".repeat(19))).toBe(0);
    expect(len("ä😀".repeat(15))).toBe(2);
    expect(codePoints("ä😀")).toBe(2);
  });

  it("scores the description, URL and indexability", () => {
    const meta = (metaDescription: string) =>
      pointsOf(
        score({ search: { metaDescription } }),
        "search",
        "metaDescription",
      );
    expect(meta("")).toBe(0);
    expect(meta("x".repeat(69))).toBe(1);
    expect(meta("x".repeat(70))).toBe(3);
    expect(meta("x".repeat(160))).toBe(3);
    expect(meta("x".repeat(161))).toBe(1);
    expect(
      pointsOf(
        score({ search: { urlMatch: "partial" } }),
        "search",
        "urlKeyword",
      ),
    ).toBe(1);
    expect(
      pointsOf(score({ search: { indexable: true } }), "search", "indexable"),
    ).toBe(3);
  });
});

describe("heading checks", () => {
  it("scores H1, H2, H3 and the keyword in subheadings", () => {
    const h = (
      over: DeepPartial<PageComparisonSignals["headings"]>,
      id: string,
    ) => pointsOf(score({ headings: over }), "headings", id);
    expect(h({ h1: 1 }, "h1")).toBe(4);
    expect(h({ h1: 2 }, "h1")).toBe(2);
    expect(h({ h1: 0 }, "h1")).toBe(0);
    expect([0, 1, 2, 3, 4, 5, 6].map((h2) => h({ h2 }, "h2Count"))).toEqual([
      0, 1, 2, 2, 3, 3, 4,
    ]);
    expect([0, 1, 2, 3].map((h3) => h({ h3 }, "h3Count"))).toEqual([
      0, 1, 1, 2,
    ]);
    expect(h({ keywordInSubheadings: "partial" }, "keywordInSubheadings")).toBe(
      1,
    );
    expect(h({ keywordInSubheadings: "exact" }, "keywordInSubheadings")).toBe(
      3,
    );
  });

  it("checks the order of the outline", () => {
    const o = (levels: number[]) =>
      outlineOrderOk(levels.map((level) => ({ level: level as 1, text: "x" })));
    expect(o([])).toBe(false);
    expect(o([1, 3])).toBe(false);
    expect(o([1, 2, 3, 2, 3, 1])).toBe(true);
    expect(o([2, 3, 2])).toBe(true);
    expect(o([3, 2, 3, 3])).toBe(true);
    expect(o([2, 2, 3, 3, 3])).toBe(true);
    expect(o([2, 1, 3])).toBe(false);
    expect(
      pointsOf(score({ headings: { outline: [] } }), "headings", "order"),
    ).toBe(0);
  });
});

describe("lighthouse checks", () => {
  const lh = (median: Partial<typeof goodMedian>, id: string) =>
    pointsOf(
      computeScore({ signals: signalsOf(), lighthouse: lighthouseOf(median) }),
      "lighthouse",
      id,
    );

  it("scores performance proportionally", () => {
    expect(lh({ performance: 50 }, "performance")).toBe(3);
    expect(lh({ performance: 92 }, "performance")).toBe(6);
    expect(lh({ performance: 10 }, "performance")).toBe(1);
  });

  it("scores the metrics at their boundaries", () => {
    expect([2.5, 2.6, 4, 4.1].map((v) => lh({ lcpSeconds: v }, "lcp"))).toEqual(
      [3, 1, 1, 0],
    );
    expect([0.1, 0.11, 0.25, 0.26].map((v) => lh({ cls: v }, "cls"))).toEqual([
      2, 1, 1, 0,
    ]);
    expect([200, 201, 600, 601].map((v) => lh({ tbtMs: v }, "tbt"))).toEqual([
      2, 1, 1, 0,
    ]);
    expect([800, 801].map((v) => lh({ ttfbMs: v }, "ttfb"))).toEqual([1, 0]);
    expect(lh({ accessibility: 90, bestPractices: 90 }, "quality")).toBe(1);
    expect(lh({ accessibility: 89 }, "quality")).toBe(0);
  });
});

describe("trust and link checks", () => {
  it("scores trust signals", () => {
    const t = (
      trust: DeepPartial<PageComparisonSignals["trust"]>,
      id: string,
    ) => pointsOf(score({ trust }), "trust", id);
    expect(t({ authorName: "A" }, "author")).toBe(3);
    expect(t({ datePublished: "2024-01-01" }, "date")).toBe(1);
    expect(
      t({ datePublished: "2024-01-01", dateModified: "2025-01-01" }, "date"),
    ).toBe(2);
    expect(t({ reviews: { count: 1 } }, "reviews")).toBe(2);
    expect(
      [0, 1, 2, 3].map((externalSources) => t({ externalSources }, "sources")),
    ).toEqual([0, 1, 1, 2]);
    expect(
      t(
        { structuredDataTypes: ["WebPage", "BreadcrumbList"] },
        "structuredData",
      ),
    ).toBe(0);
    expect(
      t({ structuredDataTypes: ["WebPage", "FAQPage"] }, "structuredData"),
    ).toBe(1);
    expect(hasMeaningfulStructuredData([])).toBe(false);
  });

  it("scores links", () => {
    const l = (
      links: DeepPartial<PageComparisonSignals["links"]>,
      id: string,
    ) => pointsOf(score({ links }), "links", id);
    expect(
      [2, 3, 9, 10, 19, 20, 39, 40].map((internal) =>
        l({ internal }, "internalLinks"),
      ),
    ).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
    expect(
      [0, 1, 2, 4, 5].map((internalInContent) =>
        l({ internalInContent }, "internalInContent"),
      ),
    ).toEqual([0, 1, 2, 2, 3]);
    expect(
      [0, 1, 2, 3, 4, 5].map((external) => l({ external }, "externalLinks")),
    ).toEqual([0, 1, 1, 2, 2, 3]);
  });
});
