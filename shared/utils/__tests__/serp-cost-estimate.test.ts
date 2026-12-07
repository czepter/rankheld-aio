import { describe, expect, it } from "vitest";
import {
  SERP_COST_PRICES_AS_OF,
  SERP_OPERATOR_MULTIPLIER,
  SERP_PAGE_USD,
  SERP_POISON_CHECK_PAGES,
  VOLUME_KEYWORDS_PER_TASK,
  VOLUME_TASK_USD,
} from "../serp-cost-prices";
import {
  countSerpOperatorKeywords,
  FREQUENCY_INTERVAL_DAYS,
  formatUsdEstimate,
  hasSerpOperator,
  measurementsPerMonth,
  SERP_OPERATORS,
  serpPagesForDepth,
  serpTaskUsd,
  usdRange,
  usdRangeForMode,
  volumeTaskCount,
} from "../serp-cost-estimate";
import {
  isSerpKeywordDue,
  SERP_FETCH_FREQUENCIES,
} from "../serp-fetch-frequency";

describe("price constants", () => {
  it("pin the prices verified on 2026-12-07", () => {
    expect(SERP_PAGE_USD).toBe(0.0006);
    expect(SERP_POISON_CHECK_PAGES).toBe(1);
    expect(SERP_OPERATOR_MULTIPLIER).toBe(5);
    expect(VOLUME_TASK_USD).toBe(0.06);
    expect(VOLUME_KEYWORDS_PER_TASK).toBe(1000);
    expect(SERP_COST_PRICES_AS_OF).toBe("2026-12-07");
  });
});

describe("serpPagesForDepth", () => {
  it("rounds the depth up to full pages of ten", () => {
    expect(serpPagesForDepth(10)).toBe(1);
    expect(serpPagesForDepth(15)).toBe(2);
    expect(serpPagesForDepth(20)).toBe(2);
    expect(serpPagesForDepth(21)).toBe(3);
    expect(serpPagesForDepth(100)).toBe(10);
  });

  it("charges at least one page for a degenerate depth", () => {
    expect(serpPagesForDepth(0)).toBe(1);
    expect(serpPagesForDepth(-5)).toBe(1);
  });
});

describe("serpTaskUsd", () => {
  it("charges the full base price for every page plus one page for the poison check", () => {
    // 10 results: 1 page + 1 check page = 2x the old price
    expect(serpTaskUsd({ depth: 10, hasOperator: false })).toBeCloseTo(
      0.0012,
      6,
    );
    expect(serpTaskUsd({ depth: 15, hasOperator: false })).toBeCloseTo(
      0.0018,
      6,
    );
    expect(serpTaskUsd({ depth: 20, hasOperator: false })).toBeCloseTo(
      0.0018,
      6,
    );
    expect(serpTaskUsd({ depth: 21, hasOperator: false })).toBeCloseTo(
      0.0024,
      6,
    );
    // 100 results: 10% more than before
    expect(serpTaskUsd({ depth: 100, hasOperator: false })).toBeCloseTo(
      0.0066,
      6,
    );
  });

  it("multiplies by five when the keyword uses an operator", () => {
    expect(serpTaskUsd({ depth: 20, hasOperator: true })).toBeCloseTo(0.009, 6);
  });
});

describe("search operators", () => {
  it("lists the 14 operators of the DataForSEO price page", () => {
    expect([...SERP_OPERATORS].sort()).toEqual(
      [
        "allinanchor",
        "allintext",
        "allintitle",
        "allinurl",
        "define",
        "filetype",
        "id",
        "inanchor",
        "info",
        "intext",
        "intitle",
        "inurl",
        "link",
        "site",
      ].sort(),
    );
  });

  it.each([
    "site:example.com",
    "seo tool site:example.com",
    "SITE:example.com",
    "intitle:rankheld",
    "foo -inurl:blog",
    "allintitle:rank tracker",
    "filetype:pdf seo",
    'seo "inanchor:tool"',
    "define:serp",
    "(info:example.com)",
  ])("detects an operator in %s", (keyword) => {
    expect(hasSerpOperator(keyword)).toBe(true);
  });

  it.each([
    "seo tool",
    "site example com",
    "how to define: a keyword",
    "valid:ation",
    "website:test",
    "paid:media",
    "info: has a space",
    "https://example.com",
    "",
  ])("does not flag %s", (keyword) => {
    expect(hasSerpOperator(keyword)).toBe(false);
  });

  it("counts keywords, not operators", () => {
    expect(
      countSerpOperatorKeywords(["a", "site:x.de", "site:x.de inurl:blog"]),
    ).toBe(2);
  });

  // NOT VERIFIED: DataForSEO does not state publicly whether several operators
  // in one keyword multiply (5x per operator, 5^n) or apply once. The estimate
  // uses a flat factor 5 per keyword; pin that so a change is deliberate.
  it("applies a flat factor 5 for several operators (multi-operator pricing not verified)", () => {
    const single = serpTaskUsd({ depth: 20, hasOperator: true });
    expect(hasSerpOperator("site:a.de inurl:blog intitle:seo")).toBe(true);
    expect(single).toBeCloseTo(0.0018 * 5, 6);
  });
});

describe("measurementsPerMonth", () => {
  it("derives the monthly count from the cadence interval", () => {
    expect(measurementsPerMonth("high")).toBeCloseTo(30.4375, 4);
    expect(measurementsPerMonth("medium")).toBeCloseTo(30.4375 / 7, 4);
    expect(measurementsPerMonth("low")).toBeCloseTo(30.4375 / 30, 4);
  });

  it("keeps the intervals in step with isSerpKeywordDue", () => {
    const now = new Date("2026-11-10T04:00:00Z");
    const daysAgo = (days: number) =>
      new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    for (const tier of SERP_FETCH_FREQUENCIES) {
      const interval = FREQUENCY_INTERVAL_DAYS[tier];
      expect(
        isSerpKeywordDue({
          fetchFrequency: tier,
          lastEnqueuedAt: daysAgo(interval),
          now,
        }),
      ).toBe(true);
      if (interval > 1) {
        expect(
          isSerpKeywordDue({
            fetchFrequency: tier,
            lastEnqueuedAt: daysAgo(interval - 1),
            now,
          }),
        ).toBe(false);
      }
    }
  });
});

describe("isSerpKeywordDue", () => {
  it("is not pushed a day later by the seconds the last enqueue took", () => {
    const due = (fetchFrequency: "medium" | "low", now: string) =>
      isSerpKeywordDue({
        fetchFrequency,
        lastEnqueuedAt: new Date("2026-11-03T04:00:07Z"),
        now: new Date(now),
      });
    expect(due("medium", "2026-11-10T04:00:00Z")).toBe(true);
    expect(due("medium", "2026-11-09T04:00:00Z")).toBe(false);
    expect(due("low", "2026-12-03T04:00:00Z")).toBe(true);
    expect(due("low", "2026-12-02T04:00:00Z")).toBe(false);
  });
});

describe("usdRange", () => {
  it("returns the typical value and the worst case with retries", () => {
    const range = usdRange(0.0012, 2);
    expect(range.typicalUsd).toBeCloseTo(0.0012, 8);
    expect(range.worstCaseUsd).toBeCloseTo(0.0036, 8);
  });

  it("scales both by the number of measurements", () => {
    const range = usdRange(0.0012, 2, 10);
    expect(range.typicalUsd).toBeCloseTo(0.012, 8);
    expect(range.worstCaseUsd).toBeCloseTo(0.036, 8);
  });
});

describe("usdRangeForMode", () => {
  it("is usdRange for fire & forget", () => {
    expect(usdRangeForMode(0.0012, "once", 2, 10)).toEqual(
      usdRange(0.0012, 2, 10),
    );
  });

  it("is twice usually and three times at most for be sure, retries included", () => {
    const range = usdRangeForMode(0.0012, "be_sure", 2, 10);
    expect(range.typicalUsd).toBeCloseTo(0.024, 8);
    expect(range.worstCaseUsd).toBeCloseTo(0.036, 8);
  });

  it("matches the spec example: depth 20, daily", () => {
    const perMonth = measurementsPerMonth("high");
    const once = usdRangeForMode(0.0012, "once", 2, perMonth);
    const beSure = usdRangeForMode(0.0012, "be_sure", 2, perMonth);
    expect(once.typicalUsd).toBeCloseTo(0.0365, 4);
    expect(once.worstCaseUsd).toBeCloseTo(0.1096, 4);
    expect(beSure.typicalUsd).toBeCloseTo(0.07305, 5);
    expect(beSure.worstCaseUsd).toBeCloseTo(0.1096, 4);
  });
});

describe("volumeTaskCount", () => {
  it("counts one task per location and language, 1000 keywords each", () => {
    expect(volumeTaskCount([])).toBe(0);
    expect(
      volumeTaskCount([
        { locationCode: 2276, languageCode: "de", keywords: 1 },
        { locationCode: 2276, languageCode: "de", keywords: 1000 },
        { locationCode: 2276, languageCode: "en", keywords: 5 },
      ]),
    ).toBe(3);
  });

  it("ignores empty groups", () => {
    expect(
      volumeTaskCount([{ locationCode: 1, languageCode: "de", keywords: 0 }]),
    ).toBe(0);
  });
});

describe("formatUsdEstimate", () => {
  it("uses four decimals below one cent and two above", () => {
    expect(formatUsdEstimate(0.0012, "en")).toBe("$0.0012");
    expect(formatUsdEstimate(0.5218, "en")).toBe("$0.52");
    expect(formatUsdEstimate(0, "en")).toBe("$0.00");
  });

  it("formats with the locale's separators", () => {
    expect(formatUsdEstimate(0.0612, "de")).toMatch(/^0,06\s\$$/);
  });
});
