import { describe, expect, it } from "vitest";

import {
  buildSerpTaskPostBody,
  buildVolumeTaskPostBody,
  isVolumePostback,
  ownRankForDomain,
  parseSerpPayload,
  parseVolumePayload,
} from "../dataforseo";
import {
  dedupeSerpKeywordUnits,
  normalizeSerpKeyword,
  serpKeywordUnitKey,
  type SerpKeywordUnit,
} from "~~/shared/utils/serp-keyword-normalize";

const serpPostback = {
  tasks: [
    {
      id: "task-123",
      tag: "run-abc:42",
      result: [
        {
          keyword: "seo tool",
          items: [
            { type: "featured_snippet", rank_group: 1, url: "https://a.com" },
            {
              type: "organic",
              rank_group: 1,
              rank_absolute: 2,
              url: "https://example.com/seo",
              domain: "example.com",
              title: "Example SEO",
            },
            {
              type: "organic",
              rank_group: 3,
              rank_absolute: 5,
              url: "https://www.rival.com/",
              domain: "www.rival.com",
              title: "Rival",
            },
            {
              type: "organic",
              rank_group: 2,
              rank_absolute: 4,
              url: "https://other.com/",
              domain: "other.com",
              title: "Other",
            },
            { type: "people_also_ask", rank_group: 4 },
          ],
        },
      ],
    },
  ],
};

describe("parseSerpPayload", () => {
  it("extracts organic items sorted by rank_group", () => {
    const result = parseSerpPayload(serpPostback);
    expect(result.items.map((i) => i.rank)).toEqual([1, 2, 3]);
    expect(result.items[0]).toMatchObject({
      rank: 1,
      domain: "example.com",
      url: "https://example.com/seo",
    });
    expect(result.resultCount).toBe(3);
  });

  it("captures SERP features and reconciliation tag", () => {
    const result = parseSerpPayload(serpPostback);
    expect(result.features).toEqual(["featured_snippet", "people_also_ask"]);
    expect(result.tag).toBe("run-abc:42");
    expect(result.providerTaskId).toBe("task-123");
  });

  it("parses the real cost from the task response", () => {
    const payload = {
      tasks: [
        {
          id: "task-123",
          tag: "run-abc:42",
          cost: 0.006,
          result: [{ items: [] }],
        },
      ],
    };
    const result = parseSerpPayload(payload);
    expect(result.cost).toBe(0.006);
  });

  it("defaults cost to 0 when the field is absent", () => {
    const payload = {
      tasks: [{ id: "task-123", tag: "run-abc:42", result: [{ items: [] }] }],
    };
    const result = parseSerpPayload(payload);
    expect(result.cost).toBe(0);
  });

  it("ignores organic rows without rank or url and non-organic types", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "x:1",
          result: [
            {
              items: [
                { type: "organic", url: "https://no-rank.com" },
                { type: "organic", rank_group: 1 },
                { type: "paid", rank_group: 1, url: "https://ad.com" },
              ],
            },
          ],
        },
      ],
    });
    expect(result.items).toEqual([]);
    expect(result.features).toEqual([]);
  });

  it("returns an empty result for a malformed / empty payload", () => {
    expect(parseSerpPayload(null).items).toEqual([]);
    expect(parseSerpPayload({ tasks: [] }).items).toEqual([]);
    expect(parseSerpPayload({}).resultCount).toBe(0);
  });

  it("extracts the technical unit key from the task's data block", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          data: {
            keyword: "SEO Tool",
            location_code: 2276,
            language_code: "de",
            device: "mobile",
          },
          result: [{ items: [] }],
        },
      ],
    });
    expect(result.unitKey).toEqual({
      normalizedKeyword: normalizeSerpKeyword("SEO Tool"),
      locationCode: 2276,
      languageCode: "de",
      device: "mobile",
    });
  });

  it("defaults unit-key device to desktop and is null without location/language", () => {
    const withoutDevice = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          data: { keyword: "k", location_code: 1, language_code: "en" },
          result: [{ items: [] }],
        },
      ],
    });
    expect(withoutDevice.unitKey?.device).toBe("desktop");

    const noData = parseSerpPayload({
      tasks: [{ id: "t", tag: "run:1", result: [{ items: [] }] }],
    });
    expect(noData.unitKey).toBeNull();
  });

  it("extracts the crawl date from the result row datetime", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [{ datetime: "2026-07-23 12:34:56 +00:00", items: [] }],
        },
      ],
    });
    expect(result.measuredDate).toBe("2026-07-23");
  });

  it("measuredDate is null when no result row carries a datetime", () => {
    const result = parseSerpPayload({
      tasks: [{ id: "t", tag: "run:1", result: [{ items: [] }] }],
    });
    expect(result.measuredDate).toBeNull();
  });
});

describe("ownRankForDomain", () => {
  it("matches ignoring www and returns best rank", () => {
    const { items } = parseSerpPayload(serpPostback);
    expect(ownRankForDomain(items, "example.com")).toBe(1);
    expect(ownRankForDomain(items, "www.rival.com")).toBe(3);
    expect(ownRankForDomain(items, "absent.com")).toBeNull();
  });

  it("matches subdomains of the needle", () => {
    const items = [
      {
        rank: 4,
        url: "https://blog.acme.com/x",
        domain: "blog.acme.com",
        title: "",
      },
    ];
    expect(ownRankForDomain(items, "acme.com")).toBe(4);
  });
});

describe("parseVolumePayload", () => {
  it("normalizes google-ads volume rows", () => {
    const rows = parseVolumePayload({
      tasks: [
        {
          id: "v1",
          result: [
            {
              keyword: "seo tool",
              search_volume: 12100,
              cpc: 3.5,
              competition_index: 42,
              monthly_searches: [
                { year: 2026, month: 6, search_volume: 12000 },
                { year: 2026, month: 5, search_volume: null },
              ],
            },
          ],
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      keyword: "seo tool",
      searchVolume: 12100,
      cpc: 3.5,
      competitionIndex: 42,
    });
    expect(rows[0]!.monthlySearches).toEqual([
      { year: 2026, month: 6, searchVolume: 12000 },
      { year: 2026, month: 5, searchVolume: 0 },
    ]);
  });
});

describe("parseVolumePayload location/language", () => {
  it("attaches task-level location and language to each row", () => {
    const rows = parseVolumePayload({
      tasks: [
        {
          id: "v1",
          data: { location_code: 2276, language_code: "de" },
          result: [
            {
              keyword: "seo tool",
              search_volume: 12100,
              cpc: 3.5,
              competition_index: 42,
              monthly_searches: [{ year: 2026, month: 6, search_volume: 12000 }],
            },
          ],
        },
      ],
    });
    expect(rows[0]).toMatchObject({
      keyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 12100,
    });
  });
});

describe("isVolumePostback", () => {
  it("returns true for a keywords-data volume payload", () => {
    expect(
      isVolumePostback({
        tasks: [
          {
            id: "v1",
            result: [{ keyword: "x", search_volume: 10, monthly_searches: [] }],
          },
        ],
      }),
    ).toBe(true);
  });

  it("returns false for a SERP payload", () => {
    expect(
      isVolumePostback({
        tasks: [{ id: "s1", tag: "run:1", result: [{ items: [] }] }],
      }),
    ).toBe(false);
  });
});

describe("buildSerpTaskPostBody", () => {
  it("includes postback fields and maps device to os", () => {
    const [body] = buildSerpTaskPostBody(
      [
        {
          keyword: "seo tool",
          locationCode: 2276,
          languageCode: "de",
          device: "mobile",
          depth: 100,
          tag: "run:1",
        },
      ],
      "https://app.example/api/serp/postback/secret",
    );
    expect(body).toMatchObject({
      keyword: "seo tool",
      location_code: 2276,
      language_code: "de",
      device: "mobile",
      os: "android",
      depth: 100,
      tag: "run:1",
      postback_url: "https://app.example/api/serp/postback/secret",
      postback_data: "advanced",
    });
  });

  it("omits postback fields when no url configured", () => {
    const [body] = buildSerpTaskPostBody(
      [
        {
          keyword: "x",
          locationCode: 1,
          languageCode: "en",
          device: "desktop",
          depth: 10,
          tag: "t",
        },
      ],
      null,
    );
    expect(body).not.toHaveProperty("postback_url");
    expect(body.os).toBe("windows");
  });
});

describe("buildVolumeTaskPostBody", () => {
  it("groups keywords by location+language into one task each", () => {
    const bodies = buildVolumeTaskPostBody(
      [
        { keyword: "a", locationCode: 2276, languageCode: "de" },
        { keyword: "b", locationCode: 2276, languageCode: "de" },
        { keyword: "c", locationCode: 2840, languageCode: "en" },
      ],
      null,
    );
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({
      keywords: ["a", "b"],
      location_code: 2276,
      language_code: "de",
    });
    expect(bodies[1]!.keywords).toEqual(["c"]);
  });
});

describe("serp keyword normalization + dedup", () => {
  it("normalizes identically to the GSC normalizer", () => {
    expect(normalizeSerpKeyword("  SEO   Tool ")).toBe("seo tool");
  });

  it("collapses identical technical units, keeps device/location distinct", () => {
    const units: SerpKeywordUnit[] = [
      {
        normalizedKeyword: "seo tool",
        locationCode: 2276,
        languageCode: "de",
        device: "desktop",
      },
      {
        normalizedKeyword: "seo tool",
        locationCode: 2276,
        languageCode: "de",
        device: "desktop",
      },
      {
        normalizedKeyword: "seo tool",
        locationCode: 2276,
        languageCode: "de",
        device: "mobile",
      },
      {
        normalizedKeyword: "seo tool",
        locationCode: 2840,
        languageCode: "de",
        device: "desktop",
      },
    ];
    const deduped = dedupeSerpKeywordUnits(units);
    expect(deduped).toHaveLength(3);
  });

  it("produces a stable unit key", () => {
    const unit: SerpKeywordUnit = {
      normalizedKeyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      device: "desktop",
    };
    expect(serpKeywordUnitKey(unit)).toBe(serpKeywordUnitKey({ ...unit }));
  });
});
