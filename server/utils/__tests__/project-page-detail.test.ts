import { describe, expect, it } from "vitest";
import {
  aggregateProjectPageDetail,
  buildProjectPageStatus,
} from "../project-page-detail";

describe("aggregateProjectPageDetail", () => {
  it("returns page-specific query rows and daily trend", () => {
    const detail = aggregateProjectPageDetail(
      [
        {
          date: "2026-04-01",
          clicks: 1,
          impressions: 10,
          position: 1,
        },
        {
          date: "2026-04-02",
          clicks: 2,
          impressions: 30,
          position: 5,
        },
        {
          date: "2026-04-02",
          clicks: 3,
          impressions: 20,
          position: 11,
        },
      ],
      [
        {
          date: "2026-04-01",
          query: "alpha",
          clicks: 1,
          impressions: 10,
          position: 1,
        },
        {
          date: "2026-04-02",
          query: "alpha",
          clicks: 2,
          impressions: 30,
          position: 5,
        },
        {
          date: "2026-04-02",
          query: "beta",
          clicks: 4,
          impressions: 20,
          position: 11,
        },
      ],
      "2026-04-02",
      "2026-04-01",
    );

    expect(detail.trend).toEqual([
      {
        date: "2026-04-01",
        clicks: 1,
        impressions: 10,
        ctr: 0.1,
        position: 1,
        queries: 1,
        queriesTop1: 1,
        queriesTop3: 1,
        queriesTop10: 1,
      },
      {
        date: "2026-04-02",
        clicks: 5,
        impressions: 50,
        ctr: 0.1,
        position: 7.4,
        queries: 2,
        queriesTop1: 0,
        queriesTop3: 0,
        queriesTop10: 1,
      },
    ]);
    expect(detail.queries).toEqual([
      {
        query: "beta",
        clicks: 4,
        impressions: 20,
        ctr: 20,
        position: 11,
        change: 0,
      },
      {
        query: "alpha",
        clicks: 3,
        impressions: 40,
        ctr: 7.5,
        position: 4,
        change: -4,
      },
    ]);
    expect(detail.coverage).toEqual({
      queryCount: 2,
      top1Count: 0,
      top3Count: 0,
      top10Count: 1,
    });
    expect(detail.topQuery?.query).toBe("beta");
    expect(detail.lastDate).toBe("2026-04-02");
  });

  it("keeps unassigned query rows out of position coverage buckets", () => {
    const detail = aggregateProjectPageDetail(
      [{ date: "2026-04-01", clicks: 42 }],
      [
        {
          date: "2026-04-01",
          query: "Nicht zugeordnet",
          clicks: 42,
          impressions: 200,
          position: null,
        },
      ],
      "2026-04-01",
      "2026-03-25",
    );

    expect(detail.queries).toEqual([
      {
        query: "Nicht zugeordnet",
        clicks: 42,
        impressions: 200,
        ctr: 21,
        position: null,
        change: null,
      },
    ]);
    expect(detail.coverage).toEqual({
      queryCount: 1,
      top1Count: 0,
      top3Count: 0,
      top10Count: 0,
    });
  });
});

describe("buildProjectPageStatus", () => {
  it("returns current page status and status check history", () => {
    expect(
      buildProjectPageStatus(
        {
          firstSeenDate: null,
          createdAt: new Date("2022-01-03T12:00:00.000Z"),
          canonicalUrl: "https://50mm-freunde.de/hochzeitsfotograf-jena/",
          metaRobots: "index, follow",
          robotsBlocked: false,
          statusCode: 404,
          lastStatusCheckAt: new Date("2026-04-21T10:30:00.000Z"),
        },
        "sitemap-posts.xml",
        [
          {
            capturedAt: new Date("2026-04-21T10:30:00.000Z"),
            statusCode: 404,
            redirectChain: [
              "https://50mm-freunde.de/hochzeitsfotograf-jena-alt/",
            ],
            finalUrl: "https://galerie.50mm-freunde.de/",
            canonicalUrl: "https://50mm-freunde.de/hochzeitsfotograf-jena/",
            metaRobots: "noindex, follow",
            robotsBlocked: true,
            errorMessage: null,
          },
          {
            capturedAt: "2026-04-20T08:15:00.000Z",
            statusCode: 200,
            redirectChain: [],
            finalUrl: "https://galerie.50mm-freunde.de/",
            canonicalUrl: null,
            metaRobots: null,
            robotsBlocked: null,
            errorMessage: null,
          },
        ],
      ),
    ).toEqual({
      firstFoundAt: "2022-01-03T12:00:00.000Z",
      discoveredVia: "sitemap-posts.xml",
      statusCode: 404,
      redirectChain: ["https://50mm-freunde.de/hochzeitsfotograf-jena-alt/"],
      finalUrl: "https://galerie.50mm-freunde.de/",
      canonicalUrl: "https://50mm-freunde.de/hochzeitsfotograf-jena/",
      metaRobots: "index, follow",
      robotsBlocked: false,
      lastStatusCheckAt: "2026-04-21T10:30:00.000Z",
      statusHistory: [
        {
          checkedAt: "2026-04-21T10:30:00.000Z",
          statusCode: 404,
          redirectChain: [
            "https://50mm-freunde.de/hochzeitsfotograf-jena-alt/",
          ],
          finalUrl: "https://galerie.50mm-freunde.de/",
          canonicalUrl: "https://50mm-freunde.de/hochzeitsfotograf-jena/",
          metaRobots: "noindex, follow",
          robotsBlocked: true,
          errorMessage: null,
        },
        {
          checkedAt: "2026-04-20T08:15:00.000Z",
          statusCode: 200,
          redirectChain: [],
          finalUrl: "https://galerie.50mm-freunde.de/",
          canonicalUrl: null,
          metaRobots: null,
          robotsBlocked: null,
          errorMessage: null,
        },
      ],
    });
  });

  it("uses the backfilled first seen date as the first found date", () => {
    expect(
      buildProjectPageStatus(
        {
          firstSeenDate: "2025-02-01",
          createdAt: new Date("2026-06-04T12:00:00.000Z"),
          canonicalUrl: null,
          metaRobots: null,
          robotsBlocked: null,
          statusCode: null,
          lastStatusCheckAt: null,
        },
        null,
        [],
      ).firstFoundAt,
    ).toBe("2025-02-01T00:00:00.000Z");
  });

  it("falls back to the newest event when the page has no current status", () => {
    expect(
      buildProjectPageStatus(
        {
          firstSeenDate: null,
          createdAt: null,
          canonicalUrl: null,
          metaRobots: null,
          robotsBlocked: null,
          statusCode: null,
          lastStatusCheckAt: null,
        },
        null,
        [
          {
            capturedAt: "2026-04-21T10:30:00.000Z",
            statusCode: 404,
            redirectChain: [],
            finalUrl: null,
            canonicalUrl: null,
            metaRobots: null,
            robotsBlocked: null,
            errorMessage: "Not found",
          },
        ],
      ),
    ).toMatchObject({
      statusCode: 404,
      lastStatusCheckAt: "2026-04-21T10:30:00.000Z",
    });
  });
});
