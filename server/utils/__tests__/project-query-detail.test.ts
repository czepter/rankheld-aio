import { describe, expect, it } from "vitest";
import { aggregateProjectQueryDetail } from "../project-query-detail";

describe("aggregateProjectQueryDetail", () => {
  it("returns query-specific ranking pages and daily trend", () => {
    const detail = aggregateProjectQueryDetail(
      [
        {
          date: "2026-04-01",
          clicks: 1,
        },
        {
          date: "2026-04-02",
          clicks: 2,
        },
        {
          date: "2026-04-02",
          clicks: 3,
        },
      ],
      [
        {
          pageId: 10,
          pageUrl: "https://example.com/a",
          clicks: 1,
          impressions: 10,
          position: 2,
        },
        {
          pageId: 10,
          pageUrl: "https://example.com/a",
          clicks: 2,
          impressions: 30,
          position: 6,
        },
        {
          pageId: 11,
          pageUrl: "https://example.com/b",
          clicks: 4,
          impressions: 20,
          position: 11,
        },
      ],
      [
        { id: 10, cuid: "page-a", url: "https://example.com/a" },
        { id: 11, cuid: "page-b", url: "https://example.com/b" },
        { id: 12, cuid: "page-c", url: "https://example.com/c" },
      ],
      [
        {
          date: "2026-03-01",
          pageId: 10,
          pageUrl: "https://example.com/a",
          clicks: 5,
          impressions: 50,
          position: 3,
        },
        {
          date: "2026-03-04",
          pageId: 12,
          pageUrl: "https://example.com/c",
          clicks: 2,
          impressions: 25,
          position: 8,
        },
        {
          date: "2026-03-06",
          pageId: 12,
          pageUrl: "https://example.com/c",
          clicks: 1,
          impressions: 15,
          position: 11,
        },
      ],
    );

    expect(detail.trend).toEqual([
      { date: "2026-04-01", clicks: 1 },
      { date: "2026-04-02", clicks: 5 },
    ]);
    expect(detail.pages).toEqual([
      {
        id: "page-b",
        url: "https://example.com/b",
        clicks: 4,
        impressions: 20,
        ctr: 20,
        position: 11,
      },
      {
        id: "page-a",
        url: "https://example.com/a",
        clicks: 3,
        impressions: 40,
        ctr: 7.5,
        position: 5,
      },
    ]);
    expect(detail.coverage).toEqual({
      pageCount: 2,
      pageCountDelta: 2,
      bestPosition: 5,
      bestPositionDelta: 0,
      top3Count: 0,
      top3CountDelta: 0,
      top10Count: 1,
      top10CountDelta: 1,
    });
    expect(detail.bestPage).toEqual({
      id: "page-a",
      url: "https://example.com/a",
      clicks: 3,
      impressions: 40,
      ctr: 7.5,
      position: 5,
    });
    expect(detail.historicalPages).toEqual([
      {
        id: "page-c",
        url: "https://example.com/c",
        clicks: 3,
        impressions: 40,
        ctr: 7.5,
        position: 9.13,
        lastDate: "2026-03-06",
      },
    ]);
    expect(detail.lastDate).toBe("2026-04-02");
  });

  it("calculates metric and coverage deltas from comparison rows", () => {
    const detail = aggregateProjectQueryDetail(
      [
        {
          date: "2026-04-01",
          clicks: 4,
          impressions: 20,
          position: 8,
        },
        {
          date: "2026-04-02",
          clicks: 6,
          impressions: 30,
          position: 4,
        },
      ],
      [
        {
          pageId: 10,
          pageUrl: "https://example.com/a",
          clicks: 4,
          impressions: 20,
          position: 8,
        },
        {
          pageId: 11,
          pageUrl: "https://example.com/b",
          clicks: 6,
          impressions: 30,
          position: 4,
        },
      ],
      [
        { id: 10, cuid: "page-a", url: "https://example.com/a" },
        { id: 11, cuid: "page-b", url: "https://example.com/b" },
        { id: 12, cuid: "page-c", url: "https://example.com/c" },
      ],
      [],
      [
        {
          date: "2026-03-01",
          clicks: 5,
          impressions: 25,
          position: 10,
        },
      ],
      [
        {
          pageId: 10,
          pageUrl: "https://example.com/a",
          clicks: 5,
          impressions: 25,
          position: 10,
        },
      ],
    );

    expect(detail.deltas).toEqual({
      clicks: 100,
      impressions: 100,
      ctr: 0,
      position: -4.4,
    });
    expect(detail.coverage).toEqual({
      pageCount: 2,
      pageCountDelta: 1,
      bestPosition: 4,
      bestPositionDelta: -6,
      top3Count: 0,
      top3CountDelta: 0,
      top10Count: 2,
      top10CountDelta: 1,
    });
  });
});
