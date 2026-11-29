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

  it("reads the tag from the echoed request when the task has none", () => {
    const echoed = { tasks: [{ id: "t", data: { tag: "run-abc:7" } }] };
    expect(parseSerpPayload(echoed).tag).toBe("run-abc:7");

    const both = {
      tasks: [{ id: "t", tag: "run-abc:8", data: { tag: "run-abc:7" } }],
    };
    expect(parseSerpPayload(both).tag).toBe("run-abc:8");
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

  it("captures organic item extras (snippet, breadcrumb, rank_absolute, sitelinks)", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "organic",
                  rank_group: 1,
                  rank_absolute: 1,
                  url: "https://example.com/",
                  domain: "example.com",
                  title: "Example",
                  description: "A short snippet.",
                  breadcrumb: "example.com › home",
                  is_featured_snippet: true,
                  highlighted: ["seo", "tool"],
                  links: [
                    { title: "Pricing", url: "https://example.com/pricing" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.items[0]).toMatchObject({
      description: "A short snippet.",
      breadcrumb: "example.com › home",
      rankAbsolute: 1,
      isFeaturedSnippet: true,
      highlighted: ["seo", "tool"],
      links: [{ title: "Pricing", url: "https://example.com/pricing" }],
    });
    expect(result.features).toContain("sitelinks");
  });

  it("reads is_featured_snippet from the checks array", () => {
    // DataForSEO removes the legacy booleans on 2027-01-20; `checks` lists
    // only the properties that are true, and is null when none are.
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "organic",
                  rank_group: 1,
                  url: "https://example.com/",
                  checks: ["is_featured_snippet", "is_highly_cited"],
                },
                {
                  type: "organic",
                  rank_group: 2,
                  url: "https://other.com/",
                  checks: null,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.items[0]?.isFeaturedSnippet).toBe(true);
    expect(result.items[1]?.isFeaturedSnippet).toBe(false);
  });

  it("old-shape organic items parse without the new optional fields", () => {
    const result = parseSerpPayload(serpPostback);
    expect(result.items[0]).toMatchObject({
      description: null,
      breadcrumb: null,
      // serpPostback's fixture item does carry rank_absolute (2); the
      // remaining new fields it never set fall back to empty/false.
      rankAbsolute: 2,
      isFeaturedSnippet: false,
      highlighted: [],
      links: [],
    });
    expect(result.features).not.toContain("sitelinks");
  });

  it("extracts feature items with position + owner for images, video, shopping, top_stories", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "images",
                  items: [
                    {
                      title: "img1",
                      domain: "imgs.com",
                      url: "https://imgs.com/1",
                    },
                  ],
                },
                {
                  type: "video",
                  items: [
                    {
                      title: "vid1",
                      domain: "video.com",
                      url: "https://video.com/1",
                    },
                  ],
                },
                {
                  type: "shopping",
                  items: [
                    {
                      title: "buy it",
                      domain: "shop.com",
                      url: "https://shop.com/x",
                    },
                  ],
                },
                {
                  type: "top_stories",
                  items: [
                    {
                      title: "news",
                      domain: "news.com",
                      url: "https://news.com/a",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "images",
        rank: 1,
        domain: "imgs.com",
        url: "https://imgs.com/1",
        title: "img1",
        blockRankAbsolute: null,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "video",
        rank: 1,
        domain: "video.com",
        url: "https://video.com/1",
        title: "vid1",
        blockRankAbsolute: null,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "shopping",
        rank: 1,
        domain: "shop.com",
        url: "https://shop.com/x",
        title: "buy it",
        blockRankAbsolute: null,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "top_stories",
        rank: 1,
        domain: "news.com",
        url: "https://news.com/a",
        title: "news",
        blockRankAbsolute: null,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
  });

  // Decision record: local_pack does NOT nest its businesses inside a
  // wrapper item's items[] array the way images/video/shopping/top_stories
  // do. Verified against DataForSEO's official docs, their own blog post on
  // extracting local pack listings, and independent web search: each
  // business in the 3-pack is its own flat item with type "local_pack" and
  // its own rank_group (1, 2, 3), directly in the parent items[] array. The
  // previous test here used the wrong nested shape and passed anyway —
  // false confidence, not real coverage.
  it("extracts local_pack businesses as flat items, each carrying its own rank_group", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "local_pack",
                  rank_group: 1,
                  rank_absolute: 3,
                  title: "Pizza Place",
                  domain: "pizzaplace.de",
                  url: "https://pizzaplace.de",
                },
                {
                  type: "local_pack",
                  rank_group: 2,
                  rank_absolute: 4,
                  title: "Other Pizza",
                  domain: "otherpizza.de",
                  url: "https://otherpizza.de",
                },
                {
                  type: "local_pack",
                  rank_group: 3,
                  rank_absolute: 4,
                  title: "Third Pizza",
                  domain: "thirdpizza.de",
                  url: "https://thirdpizza.de",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "local_pack",
        rank: 1,
        domain: "pizzaplace.de",
        url: "https://pizzaplace.de",
        title: "Pizza Place",
        blockRankAbsolute: 3,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "local_pack",
        rank: 2,
        domain: "otherpizza.de",
        url: "https://otherpizza.de",
        title: "Other Pizza",
        blockRankAbsolute: 4,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "local_pack",
        rank: 3,
        domain: "thirdpizza.de",
        url: "https://thirdpizza.de",
        title: "Third Pizza",
        blockRankAbsolute: 4,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
  });

  it("keeps a local_pack business with no captured website, using title and cid as identity", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "local_pack",
                  rank_group: 1,
                  title: "Foto Manufaktur Jena",
                  cid: "2754844324650035941",
                  phone: "+49 3641 000000",
                  rating: { value: 4.9, votes_count: 201 },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "local_pack",
        rank: 1,
        domain: null,
        url: null,
        title: "Foto Manufaktur Jena",
        blockRankAbsolute: null,
        rating: { value: 4.9, votesCount: 201 },
        phone: "+49 3641 000000",
        cid: "2754844324650035941",
      },
    ]);
  });

  it("drops a local_pack entry with no title, cid, url, or domain — nothing to identify it by", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                { type: "local_pack", rank_group: 1, phone: "+49 3641 000000" },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([]);
  });

  it("collapses a half-filled rating (value without vote count) to null", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "local_pack",
                  rank_group: 1,
                  title: "Pizza Place",
                  domain: "pizzaplace.de",
                  url: "https://pizzaplace.de",
                  rating: { value: 4.5 },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems[0]!.rating).toBeNull();
  });

  it("stamps the block's rank_absolute onto every item the block produces, not just the first", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "images",
                  rank_absolute: 3,
                  items: [
                    {
                      title: "img1",
                      domain: "imgs.com",
                      url: "https://imgs.com/1",
                    },
                    {
                      title: "img2",
                      domain: "other.com",
                      url: "https://other.com/2",
                    },
                    {
                      title: "img3",
                      domain: "third.com",
                      url: "https://third.com/3",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems.map((i) => i.blockRankAbsolute)).toEqual([
      3, 3, 3,
    ]);
  });

  it("extracts knowledge_graph as a single-entry feature item", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "knowledge_graph",
                  rank_absolute: 1,
                  title: "Acme Inc",
                  url: "https://acme.com",
                  domain: "acme.com",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "knowledge_graph",
        rank: 1,
        domain: "acme.com",
        url: "https://acme.com",
        title: "Acme Inc",
        blockRankAbsolute: 1,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
  });

  it("extracts people_also_ask source pages from expanded_element", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "people_also_ask",
                  rank_absolute: 4,
                  items: [
                    {
                      title: "What is SEO?",
                      expanded_element: [
                        {
                          url: "https://answer.com/seo",
                          domain: "answer.com",
                          title: "SEO explained",
                        },
                      ],
                    },
                    { title: "No source here" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "people_also_ask",
        rank: 1,
        domain: "answer.com",
        url: "https://answer.com/seo",
        title: "SEO explained",
        blockRankAbsolute: 4,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
  });

  it("extracts ai_overview citations from references or items, keyed by citation index", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "ai_overview",
                  rank_absolute: 1,
                  references: [
                    {
                      url: "https://source1.com/a",
                      domain: "source1.com",
                      title: "Source One",
                    },
                    {
                      url: "https://source2.com/b",
                      domain: "source2.com",
                      title: "Source Two",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "ai_overview",
        rank: 1,
        domain: "source1.com",
        url: "https://source1.com/a",
        title: "Source One",
        blockRankAbsolute: 1,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "ai_overview",
        rank: 2,
        domain: "source2.com",
        url: "https://source2.com/b",
        title: "Source Two",
        blockRankAbsolute: 1,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
  });

  it("defaults blockRankAbsolute to null rather than inventing a value when the item carries no rank_absolute", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "local_pack",
                  rank_group: 1,
                  title: "Pizza Place",
                  domain: "pizzaplace.de",
                  url: "https://pizzaplace.de",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems[0]!.blockRankAbsolute).toBeNull();
  });

  it("produces no feature items for related_searches (no owner domain to attribute)", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "related_searches",
                  items: ["seo tools", "best seo tools"],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.features).toEqual(["related_searches"]);
    expect(result.featureItems).toEqual([]);
  });

  it("captures SERP-level metadata (se_results_count, check_url, item_types, spell, refinement_chips)", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              se_results_count: 123000,
              check_url: "https://www.google.com/search?q=seo+tool",
              item_types: ["organic", "people_also_ask"],
              spell: { keyword: "seo tool" },
              refinement_chips: [{ title: "free" }, { title: "paid" }],
              items: [],
            },
          ],
        },
      ],
    });
    expect(result.seResultsCount).toBe(123000);
    expect(result.checkUrl).toBe("https://www.google.com/search?q=seo+tool");
    expect(result.itemTypes).toEqual(["organic", "people_also_ask"]);
    expect(result.spellCorrection).toBe("seo tool");
    expect(result.refinementChips).toEqual(["free", "paid"]);
  });

  it("SERP-level metadata defaults to null/empty when absent (old-shape payload)", () => {
    const result = parseSerpPayload(serpPostback);
    expect(result.seResultsCount).toBeNull();
    expect(result.checkUrl).toBeNull();
    expect(result.itemTypes).toEqual([]);
    expect(result.spellCorrection).toBeNull();
    expect(result.refinementChips).toEqual([]);
    expect(result.featureItems).toEqual([]);
  });
});

describe("parseVolumePayload extras", () => {
  it("captures competition label and top-of-page bid range", () => {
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
              competition: "HIGH",
              low_top_of_page_bid: 1.2,
              high_top_of_page_bid: 4.8,
              monthly_searches: [],
            },
          ],
        },
      ],
    });
    expect(rows[0]).toMatchObject({
      competition: "HIGH",
      lowTopOfPageBid: 1.2,
      highTopOfPageBid: 4.8,
    });
  });

  it("defaults competition/bid fields to null when absent", () => {
    const rows = parseVolumePayload({
      tasks: [
        {
          id: "v1",
          result: [
            { keyword: "seo tool", search_volume: 100, monthly_searches: [] },
          ],
        },
      ],
    });
    expect(rows[0]).toMatchObject({
      competition: null,
      lowTopOfPageBid: null,
      highTopOfPageBid: null,
    });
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
              monthly_searches: [
                { year: 2026, month: 6, search_volume: 12000 },
              ],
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
