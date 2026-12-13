import { describe, expect, it } from "vitest";

import {
  parseDomainOverview,
  parseRankedKeywords,
  parseRelevantPages,
} from "../domain-research-parse";

const wrap = (result: unknown[]) => ({
  status_code: 20000,
  tasks: [{ status_code: 20000, result }],
});

describe("parseDomainOverview", () => {
  it("reads the organic metrics", () => {
    expect(
      parseDomainOverview(
        wrap([
          {
            items: [
              {
                metrics: {
                  organic: { etv: 1234.5, count: 321 },
                  paid: { etv: 9, count: 2 },
                },
              },
            ],
          },
        ]),
      ),
    ).toEqual({ found: true, estimatedTraffic: 1234.5, organicKeywords: 321 });
  });

  it("keeps a real 0 and a missing metric apart", () => {
    expect(
      parseDomainOverview(
        wrap([{ items: [{ metrics: { organic: { etv: 0 } } }] }]),
      ),
    ).toEqual({
      found: true,
      estimatedTraffic: 0,
      organicKeywords: null,
    });
  });

  it("is not found when the provider has no row", () => {
    expect(parseDomainOverview(wrap([{ items: null }]))).toEqual({
      found: false,
      estimatedTraffic: null,
      organicKeywords: null,
    });
    expect(parseDomainOverview(null)).toMatchObject({ found: false });
  });
});

describe("parseRankedKeywords", () => {
  const item = (over: Record<string, unknown> = {}) => ({
    keyword_data: {
      keyword: "hotel jena",
      keyword_info: { search_volume: 880, cpc: 0.7 },
      keyword_properties: { keyword_difficulty: 41.6 },
    },
    ranked_serp_element: {
      serp_item: { rank_group: 3, etv: 120.2, url: "https://example.com/jena" },
    },
    ...over,
  });

  it("reads rows and the total", () => {
    expect(
      parseRankedKeywords(
        wrap([{ total_count: 4812, items_count: 1, items: [item()] }]),
      ),
    ).toEqual({
      rows: [
        {
          keyword: "hotel jena",
          rank: 3,
          volume: 880,
          estimatedTraffic: 120.2,
          cpc: 0.7,
          rankingUrl: "https://example.com/jena",
          difficulty: 42,
        },
      ],
      total: 4812,
    });
  });

  it("leaves a metric the provider does not deliver as null, never 0", () => {
    const parsed = parseRankedKeywords(
      wrap([
        {
          total_count: 1,
          items: [
            {
              keyword_data: {
                keyword: "x",
                keyword_info: { search_volume: 0, cpc: null },
              },
              ranked_serp_element: { serp_item: { rank_group: 1 } },
            },
          ],
        },
      ]),
    );
    expect(parsed.rows[0]).toEqual({
      keyword: "x",
      rank: 1,
      volume: 0,
      estimatedTraffic: null,
      cpc: null,
      rankingUrl: null,
      difficulty: null,
    });
  });

  it("is empty for a target without rows", () => {
    expect(
      parseRankedKeywords(wrap([{ total_count: 0, items: null }])),
    ).toEqual({
      rows: [],
      total: 0,
    });
    expect(parseRankedKeywords(undefined)).toEqual({ rows: [], total: null });
  });
});

describe("parseRelevantPages", () => {
  it("reads address, traffic and keyword count", () => {
    expect(
      parseRelevantPages(
        wrap([
          {
            total_count: 9,
            items: [
              {
                page_address: "https://example.com/a",
                metrics: { organic: { etv: 10, count: 4 } },
              },
              { page_address: "https://example.com/b", metrics: {} },
              { metrics: { organic: { etv: 1 } } },
            ],
          },
        ]),
      ),
    ).toEqual({
      rows: [
        { url: "https://example.com/a", estimatedTraffic: 10, keywordCount: 4 },
        {
          url: "https://example.com/b",
          estimatedTraffic: null,
          keywordCount: null,
        },
      ],
      total: 9,
    });
  });
});
