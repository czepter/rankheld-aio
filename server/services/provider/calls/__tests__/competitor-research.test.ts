import { describe, expect, it } from "vitest";

import { SERP_COMPETITORS_LIMITS } from "~~/shared/utils/competitor-research-prices";

import { buildRankedKeywordsRequest } from "../domain-research-request";
import { parseSerpCompetitors } from "../competitor-research-parse";
import { buildSerpCompetitorsRequest } from "../competitor-research-request";

const base = {
  keywords: ["b", "a"],
  locationCode: 2276,
  languageCode: "de",
  itemTypes: ["organic", "local_pack"] as const,
};

describe("buildSerpCompetitorsRequest", () => {
  it("is the same request for the same question in another order", () => {
    const a = buildSerpCompetitorsRequest({
      ...base,
      keywords: ["Zweite Frage", "erste frage"],
      itemTypes: ["organic", "local_pack"],
    });
    const b = buildSerpCompetitorsRequest({
      ...base,
      keywords: ["erste  frage", "zweite frage", "Erste Frage"],
      itemTypes: ["local_pack", "organic", "organic"],
    });
    expect(a).toEqual(b);
    expect(a).toEqual({
      keywords: ["erste frage", "zweite frage"],
      location_code: 2276,
      language_code: "de",
      item_types: ["local_pack", "organic"],
      limit: 100,
      offset: 0,
    });
  });

  it("keeps the case of the language code", () => {
    expect(
      buildSerpCompetitorsRequest({ ...base, languageCode: " zh-TW " })
        .language_code,
    ).toBe("zh-TW");
  });

  it("refuses what the provider refuses, before anything is sent", () => {
    const refused = (over: Partial<typeof base>) =>
      expect(() => buildSerpCompetitorsRequest({ ...base, ...over })).toThrow();
    refused({ keywords: [] });
    refused({ keywords: [" ", ""] });
    refused({ itemTypes: [] });
    refused({ itemTypes: ["images"] as never });
    refused({ languageCode: " " });
    refused({
      keywords: Array.from(
        { length: SERP_COMPETITORS_LIMITS.maxKeywordsPerRequest + 1 },
        (_, i) => `keyword ${i}`,
      ),
    });
  });

  it("takes the story's 100 keywords in one request: no split is needed", () => {
    expect(
      SERP_COMPETITORS_LIMITS.maxKeywordsPerRequest,
    ).toBeGreaterThanOrEqual(100);
    expect(
      buildSerpCompetitorsRequest({
        ...base,
        keywords: Array.from({ length: 100 }, (_, i) => `keyword ${i}`),
      }).keywords,
    ).toHaveLength(100);
  });
});

describe("parseSerpCompetitors", () => {
  const payload = (items: unknown, total: number | null = 2) => ({
    tasks: [{ result: [{ total_count: total, items }] }],
  });

  it("reads the documented fields and keeps a missing metric null, a real 0 as 0", () => {
    const parsed = parseSerpCompetitors(
      payload([
        {
          domain: "rivale.de",
          avg_position: 4,
          median_position: 3,
          rating: 80,
          etv: 1200.5,
          keywords_count: 7,
          visibility: 0.31,
        },
        { domain: " zero.de ", keywords_count: 0, etv: 0 },
        { domain: "" },
        { nothing: true },
      ]),
    );
    expect(parsed.total).toBe(2);
    expect(parsed.rows).toEqual([
      {
        domain: "rivale.de",
        avgPosition: 4,
        medianPosition: 3,
        rating: 80,
        estimatedTraffic: 1200.5,
        sharedKeywords: 7,
        visibility: 0.31,
        keywordPositions: null,
      },
      {
        domain: "zero.de",
        avgPosition: null,
        medianPosition: null,
        rating: null,
        estimatedTraffic: 0,
        sharedKeywords: 0,
        visibility: null,
        keywordPositions: null,
      },
    ]);
  });

  it("answers an empty list for items: null and for nonsense", () => {
    expect(parseSerpCompetitors(payload(null, 0))).toEqual({
      rows: [],
      total: 0,
    });
    expect(parseSerpCompetitors(null)).toEqual({ rows: [], total: null });
    expect(parseSerpCompetitors({ tasks: [{ result: null }] })).toEqual({
      rows: [],
      total: null,
    });
  });
});

describe("parseSerpCompetitors keywords_positions", () => {
  it("reads the positions per keyword, null when the provider gave none", () => {
    const parsed = parseSerpCompetitors({
      tasks: [
        {
          result: [
            {
              total_count: 2,
              items: [
                {
                  domain: "a.de",
                  keywords_positions: {
                    "kw one": [3, 7],
                    "kw two": 5,
                    bad: "x",
                  },
                },
                { domain: "b.de", keywords_positions: {} },
                { domain: "c.de" },
              ],
            },
          ],
        },
      ],
    });
    expect(parsed.rows.map((r) => r.keywordPositions)).toEqual([
      { "kw one": [3, 7], "kw two": [5] },
      null,
      null,
    ]);
  });
});

describe("ranked keywords in blocks", () => {
  const params = {
    target: { host: "a.de", path: "", scope: "subdomains" as const },
    locationCode: 2276,
    languageCode: "de",
    page: 1,
    pageSize: 500,
    offset: 500,
  };

  it("adds the keyword as a second sort rule only when asked: the domain research requests stay as they are", () => {
    expect(buildRankedKeywordsRequest(params).order_by).toEqual([
      "ranked_serp_element.serp_item.etv,desc",
    ]);
    const stable = buildRankedKeywordsRequest({ ...params, stableOrder: true });
    expect(stable.order_by).toEqual([
      "ranked_serp_element.serp_item.etv,desc",
      "keyword_data.keyword,asc",
    ]);
    expect(stable).toMatchObject({ limit: 500, offset: 500 });
  });
});
