import { describe, expect, it } from "vitest";

import { germanT } from "../test/locale-t";
import type { SearchOpportunityRow } from "../../shared/types/search-opportunities";
import type { StrikingDistanceRow } from "../../shared/types/striking-distance";
import {
  pageParts,
  chancePositionChange,
  queryParts,
  serpKeywordParts,
  serpPositionChange,
  serpPrimary,
} from "./search-chances";

const query = (
  overrides: Partial<StrikingDistanceRow> = {},
): StrikingDistanceRow => ({
  id: null,
  serp: null,
  query: "fotograf jena",
  impressions: 3200,
  clicks: 88,
  ctr: 2.8,
  position: 6.3,
  bestPage: null,
  change: 0.9,
  score: 94,
  demand: { raw: 3200, percentile: 0.979, weight: 0.5, points: 48 },
  value: {
    raw: 51,
    percentile: 0.94,
    weight: 0.3,
    points: 28,
    basis: "key_events",
  },
  reachability: { raw: 0.86, percentile: 0.86, weight: 0.2, points: 18 },
  valueMissing: false,
  valueMissingReason: null,
  ...overrides,
});

const page = (
  overrides: Partial<SearchOpportunityRow> = {},
): SearchOpportunityRow => ({
  pageUrl: "https://example.com/preise/",
  pageCuid: null,
  pageTitle: "Preise",
  score: 86,
  demand: { raw: 12400, percentile: 0.91, weight: 0.5, candidateQueries: 14 },
  value: { raw: 34, percentile: 0.78, weight: 0.3 },
  reachability: { raw: 0.87, percentile: 0.85, weight: 0.2, avgPosition: 6.2 },
  valueMissing: false,
  valueMissingReason: null,
  topQueries: [],
  ...overrides,
});

describe("chancePositionChange", () => {
  it("shows a better position as a rise, a worse one as a fall", () => {
    expect(chancePositionChange(germanT, 0.9)).toEqual({
      text: "▲ 0,9",
      tone: "better",
    });
    expect(chancePositionChange(germanT, -1.2)).toEqual({
      text: "▼ 1,2",
      tone: "worse",
    });
  });

  it("calls a change below a tenth none, and a missing one new", () => {
    expect(chancePositionChange(germanT, 0.04).text).toBe("±0");
    expect(chancePositionChange(germanT, null).text).toBe("neu");
  });
});

describe("queryParts", () => {
  it("words the three parts, rounding the percentile down", () => {
    expect(
      queryParts(germanT, query()).map((part) => [part.measure, part.rank]),
    ).toEqual([
      ["3.200 Impressionen", "mehr als 97 %"],
      ["51 Schlüsselereignisse der Seite", "mehr als 94 %"],
      ["Ø Position 6,3", "näher an den Top 3 als 86 %"],
    ]);
  });

  it("has no value part while analytics has nothing at all", () => {
    for (const reason of [
      "analytics_not_connected",
      "no_analytics_data",
    ] as const) {
      const parts = queryParts(
        germanT,
        query({ valueMissing: true, valueMissingReason: reason }),
      );
      expect(parts.map((part) => part.key)).toEqual(["demand", "reach"]);
    }
  });

  it("says why one query has no value", () => {
    const [, value] = queryParts(
      germanT,
      query({
        value: {
          raw: null,
          percentile: null,
          weight: 0.3,
          points: 0,
          basis: null,
        },
        valueMissing: true,
        valueMissingReason: "no_landing_page",
      }),
    );

    expect(value).toMatchObject({
      measure: "Keine Analytics-Seite zugeordnet",
      rank: null,
      missing: true,
      points: 0,
    });
  });

  it("words a single event and an engagement rate", () => {
    const value = (raw: number, basis: "key_events" | "engagement_rate") =>
      queryParts(
        germanT,
        query({
          value: { raw, percentile: 0.5, weight: 0.3, points: 15, basis },
        }),
      )[1]!.measure;

    expect(value(1, "key_events")).toBe("1 Schlüsselereignis der Seite");
    expect(value(0.62, "engagement_rate")).toBe(
      "62 % Engagement-Rate der Seite",
    );
  });
});

describe("pageParts", () => {
  it("derives the width of each part from weight and percentile", () => {
    const parts = pageParts(germanT, page(), "key_events");

    expect(parts.map((part) => Math.round(part.points))).toEqual([46, 23, 17]);
    expect(parts[0]!.measure).toBe("12.400 Impressionen auf Position 4–20");
    expect(parts[1]!.measure).toBe("34 Schlüsselereignisse");
  });

  it("explains a page with too few visits", () => {
    const [, value] = pageParts(
      germanT,
      page({
        value: { raw: null, percentile: null, weight: 0.3 },
        valueMissing: true,
        valueMissingReason: "too_few_sessions",
      }),
      "engagement_rate",
    );

    expect(value!.measure).toBe(
      "Weniger als 10 Besuche, zu wenig für eine Engagement-Rate",
    );
    expect(value!.points).toBe(0);
  });
});

describe("SERP figures", () => {
  const device = (position: number | null, change: number | null = null) => ({
    trackedKeywordId: "tk",
    position,
    previousPosition: null,
    change,
    pending: false,
  });

  it("shows whole places and nothing without a previous measurement", () => {
    expect(serpPositionChange(null)).toBeNull();
    expect(serpPositionChange(0)).toEqual({ text: "±0", tone: "neutral" });
    expect(serpPositionChange(3)).toEqual({ text: "▲ 3", tone: "better" });
    expect(serpPositionChange(-2)).toEqual({ text: "▼ 2", tone: "worse" });
  });

  it("takes desktop first and mobile where only that is tracked", () => {
    const base = {
      searchVolume: null,
      rankingUrl: null,
      fetchFrequency: "high" as const,
      lastMeasuredAt: null,
    };
    expect(
      serpPrimary({ ...base, desktop: device(5), mobile: device(8) })?.device,
    ).toBe("desktop");
    expect(
      serpPrimary({ ...base, desktop: null, mobile: device(8) })?.device,
    ).toBe("mobile");
    expect(serpPrimary({ ...base, desktop: null, mobile: null })).toBeNull();
  });

  it("uses the search volume as demand", () => {
    const [demand] = serpKeywordParts(germanT, {
      searchVolume: 1200,
      demand: { raw: 1200, percentile: 0.9, weight: 0.7, points: 63 },
      value: { raw: null, percentile: null, weight: 0, points: 0, basis: null },
      reachability: { raw: 0.8, percentile: 0.8, weight: 0.3, points: 24 },
      valueMissingReason: "analytics_not_connected",
      desktop: device(7),
      mobile: null,
    } as never);
    expect(demand!.measure).toBe("1.200 Suchanfragen im Monat");
    expect(demand!.points).toBe(63);
  });
});
