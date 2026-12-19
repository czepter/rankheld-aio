import { describe, expect, it } from "vitest";

import { BingClientError } from "../errors";
import {
  mapCrawlRows,
  mapIssueRows,
  mapLinkRows,
  mapPageRows,
  mapQueryRows,
  mapTrafficRows,
  parseCrawlIssues,
  parseCrawlStats,
  parseLinkCounts,
  parsePageStats,
  parseQueryStats,
  parseQuota,
  parseTokenResponse,
  parseTrafficStats,
  parseUrlLinks,
  parseUserSites,
} from "../parse";
import { wcfDate } from "#server/test/bing-fake-server";

const DAY = wcfDate("2026-03-07");

describe("response schemas", () => {
  it("normalises names, ignores __type and extra fields", () => {
    const rows = parseQueryStats([
      {
        __type: "QueryStats:#x",
        Query: "rankheld",
        Date: DAY,
        Clicks: 3,
        Impressions: 40,
        AvgClickPosition: 2,
        AvgImpressionPosition: 5,
        Surprise: true,
      },
    ]);
    expect(rows).toEqual([
      {
        query: "rankheld",
        date: DAY,
        clicks: 3,
        impressions: 40,
        avgClickPosition: 2,
        avgImpressionPosition: 5,
      },
    ]);
  });

  it("matches keys case-insensitively and takes numeric strings", () => {
    const rows = parseTrafficStats([
      { date: DAY, CLICKS: "4", impressions: "10" },
    ]);
    expect(rows[0]).toMatchObject({ clicks: 4, impressions: 10 });
  });

  it("treats null and a missing list as no rows", () => {
    expect(parseQueryStats(null)).toEqual([]);
    expect(parseCrawlIssues(undefined)).toEqual([]);
    expect(parseLinkCounts(null)).toEqual({ links: [], totalPages: 0 });
  });

  it("reads the page URL from Query, Page or Url", () => {
    const base = { Date: DAY, Clicks: 1, Impressions: 2 };
    expect(
      parsePageStats([{ ...base, Query: "https://a.test/" }])[0]?.page,
    ).toBe("https://a.test/");
    expect(
      parsePageStats([{ ...base, Page: "https://b.test/" }])[0]?.page,
    ).toBe("https://b.test/");
    expect(() => parsePageStats([base])).toThrow(BingClientError);
  });

  it("reads sites, crawl stats, issues, links and quota", () => {
    expect(
      parseUserSites([{ Url: "https://a.test/", IsVerified: true }]),
    ).toEqual([{ siteUrl: "https://a.test/", verified: true }]);
    expect(parseUserSites([{ Url: "https://a.test/" }])[0]?.verified).toBe(
      false,
    );
    expect(
      parseCrawlStats([{ Date: DAY, CrawledPages: 5, Code2xx: 4 }])[0],
    ).toMatchObject({ crawledPages: 5, code2xx: 4, code4xx: null });
    expect(
      parseCrawlIssues([
        { Url: "https://a.test/x", HttpCode: 404, Issues: 8, InLinks: 2 },
      ]),
    ).toEqual([
      { url: "https://a.test/x", httpCode: 404, issues: 8, inLinks: 2 },
    ]);
    expect(
      parseLinkCounts({ Links: [{ Url: "u", Count: 3 }], TotalPages: 2 }),
    ).toEqual({ links: [{ url: "u", count: 3 }], totalPages: 2 });
    expect(
      parseUrlLinks({
        Details: [{ Url: "u", AnchorText: "a" }],
        TotalPages: 1,
      }),
    ).toEqual({ details: [{ url: "u", anchorText: "a" }], totalPages: 1 });
    expect(parseQuota({ DailyQuota: 10, MonthlyQuota: 300 })).toEqual({
      dailyQuota: 10,
      monthlyQuota: 300,
    });
  });

  it("throws SCHEMA with the method name and nothing else on a mismatch", () => {
    for (const run of [
      () => parseQueryStats({ not: "a list" }),
      () => parseQueryStats([{ Query: 5, Date: DAY }]),
      () => parseTrafficStats([{ Clicks: "many", Date: DAY }]),
    ]) {
      try {
        run();
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(BingClientError);
        expect((error as BingClientError).code).toBe("SCHEMA");
        expect((error as BingClientError).message).not.toContain("many");
      }
    }
  });

  it("parses a token answer and keeps a missing refresh token null", () => {
    expect(
      parseTokenResponse({
        access_token: "a",
        token_type: "bearer",
        expires_in: 3599,
        refresh_token: "r",
      }),
    ).toEqual({
      accessToken: "a",
      refreshToken: "r",
      expiresInSeconds: 3599,
      scope: null,
    });
    expect(
      parseTokenResponse({ access_token: "a", expires_in: 3599 }).refreshToken,
    ).toBeNull();
    expect(() => parseTokenResponse({ token_type: "bearer" })).toThrow(
      BingClientError,
    );
  });
});

describe("mapTrafficRows", () => {
  it("maps the local day, dedupes with the later row winning, counts skips", () => {
    const result = mapTrafficRows([
      { date: DAY, clicks: 1, impressions: 2 },
      { date: DAY, clicks: 5, impressions: 9 },
      { date: "garbage", clicks: 1, impressions: 1 },
    ]);
    expect(result.rows).toEqual([
      { date: "2026-03-07", clicks: 5, impressions: 9 },
    ]);
    expect(result.skipped).toBe(1);
  });
});

describe("mapQueryRows", () => {
  it("stores positions untouched, including 0 on a row without clicks", () => {
    const { rows } = mapQueryRows([
      {
        query: "a",
        date: DAY,
        clicks: 0,
        impressions: 12,
        avgClickPosition: 0,
        avgImpressionPosition: 7,
      },
    ]);
    expect(rows[0]).toMatchObject({
      periodDate: "2026-03-07",
      clicks: 0,
      avgClickPosition: 0,
      avgImpressionPosition: 7,
    });
  });

  it("keeps one row per week and query and skips empty queries", () => {
    const row = {
      date: DAY,
      clicks: 1,
      impressions: 1,
      avgClickPosition: null,
      avgImpressionPosition: null,
    };
    const result = mapQueryRows([
      { ...row, query: "a" },
      { ...row, query: " a ", clicks: 9 },
      { ...row, query: "  " },
      { ...row, query: "b", date: "nope" },
    ]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.clicks).toBe(9);
    expect(result.skipped).toBe(2);
  });
});

describe("mapPageRows", () => {
  it("maps pages and skips rows with a bad date", () => {
    const result = mapPageRows([
      {
        page: "https://a.test/x",
        date: DAY,
        clicks: 2,
        impressions: 8,
        avgClickPosition: 3,
        avgImpressionPosition: 4,
      },
      {
        page: "https://a.test/y",
        date: "?",
        clicks: 2,
        impressions: 8,
        avgClickPosition: 3,
        avgImpressionPosition: 4,
      },
    ]);
    expect(result.rows.map((row) => row.pageUrl)).toEqual(["https://a.test/x"]);
    expect(result.skipped).toBe(1);
  });
});

describe("mapCrawlRows", () => {
  it("keeps missing counts null", () => {
    const { rows } = mapCrawlRows([
      {
        date: DAY,
        crawledPages: 10,
        crawlErrors: null,
        inIndex: 7,
        inLinks: null,
        code2xx: 9,
        code301: 1,
        code302: 0,
        code4xx: null,
        code5xx: null,
        allOtherCodes: null,
        blockedByRobotsTxt: null,
        containsMalware: 0,
      },
    ]);
    expect(rows[0]).toMatchObject({
      date: "2026-03-07",
      crawledPages: 10,
      crawlErrors: null,
      containsMalware: 0,
    });
  });
});

describe("mapIssueRows", () => {
  it("stamps the capture day and counts rows over the cap as skipped", () => {
    const raw = [1, 2, 3, 4].map((n) => ({
      url: `https://a.test/${n}`,
      httpCode: 404,
      issues: 8,
      inLinks: n,
    }));
    const result = mapIssueRows(raw, "2026-12-19", 3);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toEqual({
      capturedOn: "2026-12-19",
      url: "https://a.test/1",
      httpCode: 404,
      issuesFlags: 8,
      inLinks: 1,
    });
    expect(result.skipped).toBe(1);
  });
});

describe("mapLinkRows", () => {
  it("flattens pages and dedupes by URL", () => {
    const result = mapLinkRows(
      [
        {
          links: [
            { url: "u1", count: 2 },
            { url: "", count: 1 },
          ],
          totalPages: 2,
        },
        {
          links: [
            { url: "u1", count: 5 },
            { url: "u2", count: 1 },
          ],
          totalPages: 2,
        },
      ],
      "2026-12-19",
    );
    expect(result.rows).toEqual([
      { capturedOn: "2026-12-19", pageUrl: "u1", linkCount: 5 },
      { capturedOn: "2026-12-19", pageUrl: "u2", linkCount: 1 },
    ]);
    expect(result.skipped).toBe(1);
  });
});
