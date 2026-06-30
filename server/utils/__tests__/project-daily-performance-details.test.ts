import { describe, expect, it } from "vitest";
import { aggregateProjectDailyPerformanceDetails } from "../project-daily-performance-details";

describe("aggregateProjectDailyPerformanceDetails", () => {
  it("combines click and impression drivers with 7-day deltas in one sorted table", () => {
    const details = aggregateProjectDailyPerformanceDetails({
      date: "2026-06-28",
      dailyRows: [
        {
          date: "2026-06-28",
          clicks: 1,
          impressions: 53,
          position: 18.4,
        },
      ],
      baselineDailyRows: [
        {
          date: "2026-06-21",
          clicks: 0,
          impressions: 35,
          position: 19,
        },
      ],
      driverRows: [
        {
          query: "seo report tool",
          pageId: null,
          pageUrl: "https://example.com/templates/seo-report",
          clicks: 0,
          impressions: 21,
          position: 14.8,
        },
        {
          query: "rank tracker local seo",
          pageId: 10,
          pageUrl: "https://example.com/features/local-rank-tracking",
          clicks: 1,
          impressions: 9,
          position: 7.2,
        },
        {
          query: "rankheld pricing",
          pageId: 11,
          pageUrl: "https://example.com/pricing",
          clicks: 0,
          impressions: 12,
          position: 22.1,
        },
      ],
      baselineDriverRows: [
        {
          query: "seo report tool",
          pageId: null,
          pageUrl: "https://example.com/templates/seo-report",
          clicks: 0,
          impressions: 8,
          position: 15.2,
        },
        {
          query: "rank tracker local seo",
          pageId: 10,
          pageUrl: "https://example.com/features/local-rank-tracking",
          clicks: 0,
          impressions: 4,
          position: 8,
        },
        {
          query: "rankheld pricing",
          pageId: 11,
          pageUrl: "https://example.com/pricing",
          clicks: 0,
          impressions: 11,
          position: 23,
        },
      ],
      unassignedRows: [{ clicks: 0, impressions: 11, position: null }],
      baselineUnassignedRows: [{ clicks: 0, impressions: 6, position: null }],
    });

    expect(details.summary).toEqual({
      clicks: 1,
      clicksDelta7d: 1,
      impressions: 53,
      impressionsDelta7d: 18,
      ctr: 0.0189,
      position: 18.4,
    });
    expect(details.rows).toEqual([
      {
        query: "rank tracker local seo",
        pageId: 10,
        pageUrl: "https://example.com/features/local-rank-tracking",
        clicks: 1,
        clicksDelta7d: 1,
        impressions: 9,
        impressionsDelta7d: 5,
        ctr: 0.1111,
        position: 7.2,
        isAnonymized: false,
      },
      {
        query: "seo report tool",
        pageId: null,
        pageUrl: "https://example.com/templates/seo-report",
        clicks: 0,
        clicksDelta7d: 0,
        impressions: 21,
        impressionsDelta7d: 13,
        ctr: 0,
        position: 14.8,
        isAnonymized: false,
      },
      {
        query: "Anonymisierte Queries",
        pageId: null,
        pageUrl: null,
        clicks: 0,
        clicksDelta7d: 0,
        impressions: 11,
        impressionsDelta7d: 5,
        ctr: 0,
        position: null,
        isAnonymized: true,
      },
      {
        query: "rankheld pricing",
        pageId: 11,
        pageUrl: "https://example.com/pricing",
        clicks: 0,
        clicksDelta7d: 0,
        impressions: 12,
        impressionsDelta7d: 1,
        ctr: 0,
        position: 22.1,
        isAnonymized: false,
      },
    ]);
  });

  it("averages multi-day baseline rows per query-page key before calculating deltas", () => {
    const details = aggregateProjectDailyPerformanceDetails({
      date: "2026-06-28",
      dailyRows: [],
      baselineDailyRows: [],
      driverRows: [
        {
          query: "alpha",
          pageId: null,
          pageUrl: "https://example.com/a",
          clicks: 4,
          impressions: 20,
          position: 5,
        },
      ],
      baselineDriverRows: [
        {
          date: "2026-06-21",
          query: "alpha",
          pageId: null,
          pageUrl: "https://example.com/a",
          clicks: 1,
          impressions: 5,
          position: 7,
        },
        {
          date: "2026-06-22",
          query: "alpha",
          pageId: null,
          pageUrl: "https://example.com/a",
          clicks: 3,
          impressions: 15,
          position: 3,
        },
      ],
      unassignedRows: [],
      baselineUnassignedRows: [],
    });

    expect(details.rows[0]).toMatchObject({
      clicks: 4,
      clicksDelta7d: 2,
      impressions: 20,
      impressionsDelta7d: 10,
      position: 5,
    });
  });
});
