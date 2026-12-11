import { describe, expect, it } from "vitest";

import {
  parseAdsKeywordList,
  parseLabsKeywordList,
  trimAdsPayload,
} from "../keyword-research-parse";

const wrap = (result: unknown) => ({
  status_code: 20000,
  tasks: [{ status_code: 20000, result }],
});

describe("parseLabsKeywordList", () => {
  it("reads volume, CPC, competition, difficulty, intent and months", () => {
    const answer = parseLabsKeywordList(
      wrap([
        {
          total_count: 40,
          items: [
            {
              keyword: "Hochzeit Deko",
              keyword_info: {
                search_volume: 5400,
                cpc: 0.62,
                competition: 0.31,
                monthly_searches: [
                  { year: 2026, month: 11, search_volume: 6000 },
                  { year: 2026, month: 10, search_volume: null },
                ],
              },
              keyword_properties: { keyword_difficulty: 37.4 },
              search_intent_info: { main_intent: "commercial" },
            },
          ],
        },
      ]),
    );
    expect(answer.totalCount).toBe(40);
    expect(answer.rows).toEqual([
      {
        keyword: "Hochzeit Deko",
        normalizedKeyword: "hochzeit deko",
        volume: 5400,
        cpc: 0.62,
        competition: 0.31,
        difficulty: 37,
        intent: "commercial",
        monthlySearches: [
          { year: 2026, month: 11, searchVolume: 6000 },
          { year: 2026, month: 10, searchVolume: 0 },
        ],
      },
    ]);
  });

  it("leaves what the provider omits null and keeps a real 0", () => {
    const [row] = parseLabsKeywordList(
      wrap([
        {
          items: [
            {
              keyword: "no data",
              keyword_info: { search_volume: 0, cpc: null },
              keyword_properties: {},
              search_intent_info: null,
            },
          ],
        },
      ]),
    ).rows;
    expect(row).toMatchObject({
      volume: 0,
      cpc: null,
      competition: null,
      difficulty: null,
      intent: null,
      monthlySearches: null,
    });
  });

  it("maps an intent word it does not know to unknown", () => {
    const [row] = parseLabsKeywordList(
      wrap([
        {
          items: [
            { keyword: "x", search_intent_info: { main_intent: "mixed" } },
          ],
        },
      ]),
    ).rows;
    expect(row!.intent).toBe("unknown");
  });

  it("reads related keywords from keyword_data", () => {
    const { rows } = parseLabsKeywordList(
      wrap([
        {
          items: [
            {
              depth: 1,
              keyword_data: {
                keyword: "related one",
                keyword_info: { search_volume: 90 },
                keyword_properties: { keyword_difficulty: 12 },
                search_intent_info: { main_intent: "informational" },
              },
              related_keywords: ["x"],
            },
          ],
        },
      ]),
    );
    expect(rows).toMatchObject([
      { keyword: "related one", volume: 90, difficulty: 12, intent: "informational" },
    ]);
  });

  it("takes items from every result entry and skips empty keywords", () => {
    const { rows } = parseLabsKeywordList(
      wrap([
        { items: null },
        { items: [{ keyword: "a" }, { keyword: "  " }, { keyword_info: {} }] },
        { items: [{ keyword: "b" }] },
      ]),
    );
    expect(rows.map((r) => r.keyword)).toEqual(["a", "b"]);
  });

  it("answers an empty list for a payload without results", () => {
    expect(parseLabsKeywordList(null)).toEqual({ rows: [], totalCount: null });
    expect(parseLabsKeywordList({ tasks: [{ result: null }] }).rows).toEqual([]);
  });
});

describe("parseAdsKeywordList", () => {
  it("divides the 0 to 100 competition index by 100", () => {
    const rows = parseAdsKeywordList(
      wrap([
        {
          keyword: "Jena Hotel",
          search_volume: 320,
          cpc: 1.1,
          competition: "HIGH",
          competition_index: 87,
          monthly_searches: [{ year: 2026, month: 1, search_volume: 300 }],
        },
        { keyword: "nothing", search_volume: null, competition_index: null },
      ]),
    );
    expect(rows).toEqual([
      {
        keyword: "Jena Hotel",
        normalizedKeyword: "jena hotel",
        volume: 320,
        cpc: 1.1,
        competition: 0.87,
        monthlySearches: [{ year: 2026, month: 1, searchVolume: 300 }],
      },
      {
        keyword: "nothing",
        normalizedKeyword: "nothing",
        volume: null,
        cpc: null,
        competition: null,
        monthlySearches: null,
      },
    ]);
  });
});

describe("trimAdsPayload", () => {
  it("keeps the rows with the highest volume", () => {
    const payload = wrap([
      { keyword: "low", search_volume: 1 },
      { keyword: "none", search_volume: null },
      { keyword: "high", search_volume: 100 },
      { keyword: "mid", search_volume: 50 },
    ]);
    const trimmed = trimAdsPayload(payload, 2);
    expect(parseAdsKeywordList(trimmed).map((r) => r.keyword)).toEqual([
      "high",
      "mid",
    ]);
    expect(trimAdsPayload("nope", 2)).toBe("nope");
  });
});
