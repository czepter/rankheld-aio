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
        clickstream: false,
      },
    ]);
  });

  it("reads the clickstream-normalised volume from its own object", () => {
    const [row] = parseLabsKeywordList(
      wrap([
        {
          items: [
            {
              keyword: "hochzeit deko",
              keyword_info: {
                search_volume: 5400,
                monthly_searches: [{ year: 2026, month: 11, search_volume: 6000 }],
              },
              keyword_info_normalized_with_clickstream: {
                search_volume: 3900,
                is_normalized: true,
                monthly_searches: [{ year: 2026, month: 11, search_volume: 4100 }],
              },
              clickstream_keyword_info: { search_volume: 123456 },
            },
          ],
        },
      ]),
    ).rows;
    expect(row).toMatchObject({
      volume: 3900,
      monthlySearches: [{ year: 2026, month: 11, searchVolume: 4100 }],
      clickstream: true,
    });
  });

  it("falls back to keyword_info and does not mark the row when there is no clickstream volume", () => {
    const rows = parseLabsKeywordList(
      wrap([
        {
          items: [
            {
              keyword: "no object",
              keyword_info: { search_volume: 70 },
            },
            {
              keyword: "empty object",
              keyword_info: { search_volume: 80 },
              keyword_info_normalized_with_clickstream: { search_volume: null },
            },
            {
              // related_keywords nests everything under keyword_data
              keyword_data: {
                keyword: "nested",
                keyword_info: { search_volume: 90 },
                keyword_info_normalized_with_clickstream: { search_volume: 45 },
              },
            },
          ],
        },
      ]),
    ).rows;
    expect(rows.map((r) => [r.volume, r.clickstream])).toEqual([
      [70, false],
      [80, false],
      [45, true],
    ]);
  });

  it("does not mark a row as clickstream when the provider says it is not normalised (N6)", () => {
    const rows = parseLabsKeywordList(
      wrap([
        {
          items: [
            {
              keyword: "unrefined",
              keyword_info: {
                search_volume: 70,
                monthly_searches: [{ year: 2026, month: 1, search_volume: 70 }],
              },
              keyword_info_normalized_with_clickstream: {
                search_volume: 55,
                is_normalized: false,
                monthly_searches: [{ year: 2026, month: 1, search_volume: 55 }],
              },
            },
            {
              keyword: "refined",
              keyword_info: { search_volume: 70 },
              keyword_info_normalized_with_clickstream: {
                search_volume: 55,
                is_normalized: true,
              },
            },
            {
              // The flag is missing: the object has always meant normalised.
              keyword: "unflagged",
              keyword_info: { search_volume: 70 },
              keyword_info_normalized_with_clickstream: { search_volume: 55 },
            },
          ],
        },
      ]),
    ).rows;
    expect(rows.map((r) => [r.volume, r.clickstream])).toEqual([
      [70, false],
      [55, true],
      [55, true],
    ]);
    expect(rows[0]!.monthlySearches).toEqual([{ year: 2026, month: 1, searchVolume: 70 }]);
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
  it("keeps the first rows in the provider's order, not the highest volumes", () => {
    const payload = wrap([
      { keyword: "low", search_volume: 1 },
      { keyword: "none", search_volume: null },
      { keyword: "high", search_volume: 100 },
      { keyword: "mid", search_volume: 50 },
    ]);
    const trimmed = trimAdsPayload(payload, 2);
    expect(parseAdsKeywordList(trimmed).map((r) => r.keyword)).toEqual([
      "low",
      "none",
    ]);
    expect(trimAdsPayload("nope", 2)).toBe("nope");
  });
});
