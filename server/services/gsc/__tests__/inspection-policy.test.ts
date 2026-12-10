import { describe, expect, it } from "vitest";

import {
  DAILY_INSPECTION_BUDGET_PER_PROPERTY,
  REINSPECT_AFTER_DAYS,
  selectInspectionTargets,
  urlBelongsToProperty,
  type InspectionCandidate,
} from "../inspection-policy";

const NOW = new Date("2026-12-01T03:30:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

const candidate = (
  id: number,
  extra: Partial<InspectionCandidate> = {},
): InspectionCandidate => ({
  pageId: id,
  url: `https://example.com/p${id}`,
  lastInspectedAt: null,
  impressions28d: 0,
  ...extra,
});

describe("urlBelongsToProperty", () => {
  it("matches a URL-prefix property by prefix", () => {
    expect(
      urlBelongsToProperty("https://example.com/a", "https://example.com/"),
    ).toBe(true);
    expect(
      urlBelongsToProperty("https://www.example.com/a", "https://example.com/"),
    ).toBe(false);
    expect(
      urlBelongsToProperty("http://example.com/a", "https://example.com/"),
    ).toBe(false);
    expect(
      urlBelongsToProperty(
        "https://example.com/blog/x",
        "https://example.com/blog/",
      ),
    ).toBe(true);
  });

  it("matches a domain property by host and subdomains over any scheme", () => {
    const property = "sc-domain:example.com";
    expect(urlBelongsToProperty("https://example.com/a", property)).toBe(true);
    expect(urlBelongsToProperty("http://shop.example.com/a", property)).toBe(
      true,
    );
    expect(urlBelongsToProperty("https://EXAMPLE.com/a", property)).toBe(true);
    expect(urlBelongsToProperty("https://notexample.com/a", property)).toBe(
      false,
    );
    expect(urlBelongsToProperty("not a url", property)).toBe(false);
  });
});

describe("selectInspectionTargets", () => {
  const options = { propertyUrl: "sc-domain:example.com", now: NOW };

  it("skips pages inspected within the re-inspect window and foreign hosts", () => {
    const targets = selectInspectionTargets(
      [
        candidate(1, { lastInspectedAt: daysAgo(REINSPECT_AFTER_DAYS - 1) }),
        candidate(2, { lastInspectedAt: daysAgo(REINSPECT_AFTER_DAYS) }),
        candidate(3, { url: "https://other.org/x" }),
        candidate(4),
      ],
      options,
    );
    expect(targets.map((target) => target.pageId).sort()).toEqual([2, 4]);
  });

  it("puts never inspected first, then the oldest inspection, then impressions", () => {
    const targets = selectInspectionTargets(
      [
        candidate(1, { lastInspectedAt: daysAgo(10), impressions28d: 5 }),
        candidate(2, { lastInspectedAt: daysAgo(20), impressions28d: 1 }),
        candidate(3, { impressions28d: 10 }),
        candidate(4, { impressions28d: 500 }),
        candidate(5, { lastInspectedAt: daysAgo(10), impressions28d: 50 }),
      ],
      options,
    );
    expect(targets.map((target) => target.pageId)).toEqual([4, 3, 2, 5, 1]);
  });

  it("stops at the daily budget", () => {
    const many = Array.from({ length: 700 }, (_, index) =>
      candidate(index + 1, { impressions28d: index }),
    );
    const targets = selectInspectionTargets(many, options);
    expect(targets).toHaveLength(DAILY_INSPECTION_BUDGET_PER_PROPERTY);
    expect(targets[0]?.pageId).toBe(700);
    expect(
      selectInspectionTargets(many, { ...options, budget: 3 }),
    ).toHaveLength(3);
  });
});
