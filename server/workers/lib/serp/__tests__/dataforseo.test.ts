import { describe, expect, it, vi } from "vitest";

import {
  applyGotoResolutions,
  buildSerpTaskPostBody,
  buildVolumeTaskPostBody,
  compareSitesDomain,
  isVolumePostback,
  ownRankForDomain,
  parseSerpPayload,
  parseVolumePayload,
  parseVolumeStatus,
  parseVolumeTaskRequest,
} from "../dataforseo";
import { buildFeatureOwnership } from "#server/services/serp/ranking-shapes";
import {
  dedupeSerpKeywordUnits,
  normalizeSerpKeyword,
  serpKeywordUnitKey,
  type SerpKeywordUnit,
} from "~~/shared/utils/serp-keyword-normalize";

// buildFeatureOwnership is pure, but its module reaches the DB client through
// its imports. Stubbed so these parser tests keep running without a database.
vi.mock("#server/db", () => ({ db: {} }));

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

  it("reports cost as null when the field is absent", () => {
    const payload = {
      tasks: [{ id: "task-123", tag: "run-abc:42", result: [{ items: [] }] }],
    };
    const result = parseSerpPayload(payload);
    expect(result.cost).toBeNull();
  });

  it("ignores organic rows without rank or url, and unknown non-organic types", () => {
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
                {
                  type: "some_future_block",
                  rank_group: 1,
                  url: "https://x.com",
                },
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

  it("flags a SERP that the poisoned-results check restored from the web", () => {
    const restored = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "organic",
                  rank_group: 3,
                  url: "https://example.com/",
                  checks: ["from_web"],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(restored.restoredFromWeb).toBe(true);
    expect(restored.items[0]?.rank).toBe(3);

    const clean = parseSerpPayload({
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
                  checks: null,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(clean.restoredFromWeb).toBe(false);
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

  it("extracts people_also_ask questions with their expanded_element source", () => {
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
                    { expanded_element: [] },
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
        question: "What is SEO?",
      },
      {
        type: "people_also_ask",
        rank: 2,
        domain: null,
        url: null,
        title: null,
        blockRankAbsolute: 4,
        rating: null,
        phone: null,
        cid: null,
        question: "No source here",
      },
    ]);
  });

  it("keeps the answer text, its headline and further sources of an opened people_also_ask question", () => {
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
                          type: "people_also_ask_expanded_element",
                          url: "https://answer.com/seo",
                          domain: "answer.com",
                          title: "SEO explained",
                          description: "SEO is the practice of ...",
                          featured_title: "Search engine optimization",
                        },
                        {
                          url: "https://other.com/seo",
                          domain: "other.com",
                          title: "More SEO",
                          description: "Second answer",
                        },
                        { description: "no page named" },
                      ],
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
        type: "people_also_ask",
        rank: 1,
        domain: "answer.com",
        url: "https://answer.com/seo",
        title: "SEO explained",
        blockRankAbsolute: 4,
        rating: null,
        phone: null,
        cid: null,
        question: "What is SEO?",
        description: "SEO is the practice of ...",
        featuredTitle: "Search engine optimization",
        otherSources: [
          {
            domain: "other.com",
            url: "https://other.com/seo",
            title: "More SEO",
            description: "Second answer",
            featuredTitle: null,
          },
        ],
      },
    ]);
  });

  it("keeps the answer text of an opened question that names no page", () => {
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
                  items: [
                    {
                      title: "Why?",
                      expanded_element: [{ description: "text only" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems[0]).toMatchObject({
      domain: null,
      url: null,
      description: "text only",
    });
    expect(result.featureItems[0]).not.toHaveProperty("otherSources");
  });

  it("keeps a people_also_ask question whose source has neither url nor domain", () => {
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
                  items: [
                    {
                      title: "Why?",
                      expanded_element: [{ description: "text only" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toHaveLength(1);
    expect(result.featureItems[0]).toMatchObject({
      rank: 1,
      domain: null,
      url: null,
      question: "Why?",
      blockRankAbsolute: null,
    });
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

  it("emits one related_searches item per suggestion, without owner", () => {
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
                  rank_absolute: 9,
                  items: ["seo tools", "", { title: "best seo tools" }, 5],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.features).toEqual(["related_searches"]);
    expect(result.featureItems).toEqual([
      {
        type: "related_searches",
        rank: 1,
        domain: null,
        url: null,
        title: "seo tools",
        blockRankAbsolute: 9,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "related_searches",
        rank: 3,
        domain: null,
        url: null,
        title: "best seo tools",
        blockRankAbsolute: 9,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
  });

  it("emits one flat paid item per ad and flags the SERP", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "paid",
                  rank_group: 1,
                  rank_absolute: 1,
                  url: "https://ad.com/landing",
                  domain: "ad.com",
                  title: "Buy now",
                },
                {
                  type: "paid",
                  rank_group: 2,
                  rank_absolute: 2,
                  title: "Ad without link",
                },
                { type: "paid", rank_group: 3, rank_absolute: 3 },
              ],
            },
          ],
        },
      ],
    });
    expect(result.features).toEqual(["paid"]);
    expect(result.items).toEqual([]);
    expect(result.featureItems).toEqual([
      {
        type: "paid",
        rank: 1,
        domain: "ad.com",
        url: "https://ad.com/landing",
        title: "Buy now",
        blockRankAbsolute: 1,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "paid",
        rank: 2,
        domain: null,
        url: null,
        title: "Ad without link",
        blockRankAbsolute: 2,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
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

  // The project side comes out of `new URL().hostname`, which is punycode.
  it.each([
    ["www.müller.de", "xn--mller-kva.de"],
    ["xn--mller-kva.de", "müller.de"],
    ["shop.MÜLLER.de", "xn--mller-kva.de"],
  ])("matches the internationalised domain %s to %s", (domain, needle) => {
    const items = [{ rank: 5, url: "https://x/", domain, title: "" }];
    expect(ownRankForDomain(items, needle)).toBe(5);
  });

  it("does not match an item without a domain", () => {
    const items = [{ rank: 1, url: "https://x/", domain: "", title: "" }];
    expect(ownRankForDomain(items, "acme.com")).toBeNull();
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

describe("parseVolumeTaskRequest", () => {
  it("extracts normalized deduplicated keywords and market from task.data", () => {
    expect(
      parseVolumeTaskRequest({
        tasks: [
          {
            id: "v1",
            status_code: 20000,
            data: {
              location_code: 2276,
              language_code: "de",
              keywords: ["SEO  Tool", "seo tool", "  niche term "],
            },
            result: [],
          },
        ],
      }),
    ).toEqual({
      keywords: ["seo tool", "niche term"],
      locationCode: 2276,
      languageCode: "de",
    });
  });
});

describe("parseVolumeStatus", () => {
  it("parses actual_data, date_update and latest monthly_searches period", () => {
    expect(
      parseVolumeStatus({
        status_code: 20000,
        tasks: [
          {
            status_code: 20000,
            status_message: "Ok.",
            result: [
              {
                actual_data: true,
                date_update: "2026-12-10",
                last_year_in_monthly_searches: 2026,
                last_month_in_monthly_searches: 11,
              },
            ],
          },
        ],
      }),
    ).toEqual({
      actualData: true,
      dateUpdate: "2026-12-10",
      lastYear: 2026,
      lastMonth: 11,
    });
  });

  it("drops malformed date_update strings to null", () => {
    expect(
      parseVolumeStatus({
        tasks: [
          {
            status_code: 20000,
            result: [{ actual_data: false, date_update: "not-a-date" }],
          },
        ],
      }),
    ).toEqual({
      actualData: false,
      dateUpdate: null,
      lastYear: null,
      lastMonth: null,
    });
  });

  it("throws when DataForSEO returns a non-20000 task status code", () => {
    expect(() =>
      parseVolumeStatus({
        tasks: [
          {
            status_code: 50000,
            status_message: "Internal Error",
            result: null,
          },
        ],
      }),
    ).toThrow(/50000/);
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

  it("returns true for an empty or 40102 keywords-data search_volume postback", () => {
    expect(
      isVolumePostback({
        tasks: [
          {
            id: "v2",
            status_code: 40102,
            data: {
              api: "keywords_data",
              function: "search_volume",
              keywords: ["obscure query"],
              location_code: 2276,
              language_code: "de",
            },
            result: null,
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

describe("image block entries", () => {
  it("takes the domain from the page when the entry names none", () => {
    const parsed = parseSerpPayload({
      tasks: [
        {
          result: [
            {
              items: [
                {
                  type: "images",
                  rank_absolute: 8,
                  items: [
                    { url: "https://example.com/bauch/" },
                    { url: "https://www.google.com/imgres?q=x" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(parsed.featureItems.map((item) => item.domain)).toEqual([
      "example.com",
      null,
    ]);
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

  it("asks DataForSEO to load an asynchronous AI overview by default", () => {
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
    expect(body).toMatchObject({ load_async_ai_overview: true });
  });

  it("respects loadAsyncAiOverview: false while defaulting omitted inputs to true", () => {
    const bodies = buildSerpTaskPostBody(
      [
        {
          keyword: "x",
          locationCode: 1,
          languageCode: "en",
          device: "desktop",
          depth: 10,
          tag: "t:1",
        },
        {
          keyword: "x",
          locationCode: 1,
          languageCode: "en",
          device: "desktop",
          depth: 10,
          tag: "t:2",
          loadAsyncAiOverview: true,
        },
        {
          keyword: "x",
          locationCode: 1,
          languageCode: "en",
          device: "desktop",
          depth: 10,
          tag: "t:3",
          loadAsyncAiOverview: false,
        },
      ],
      null,
    );
    expect(bodies.map((b) => b.load_async_ai_overview)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("asks DataForSEO to resolve poisoned SERPs", () => {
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
    expect(body.resolve_poisoned_results).toBe(true);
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

describe("parseSerpPayload: compare_sites", () => {
  const OWN_DOMAIN = "own-domain.de";
  const GOTO = "https://google.com/goto?url=CAESabc";

  function element(extra: Record<string, unknown> = {}) {
    return {
      type: "compare_sites_element",
      title: "Example Studio",
      url: "http://www.example-studio.de/",
      domain: "www.example-studio.de",
      source: "www.example-studio.de",
      image_url: "https://img.example/1.jpg",
      ...extra,
    };
  }

  const organicResults = [
    {
      type: "organic",
      rank_group: 1,
      rank_absolute: 1,
      url: "https://rival.de/",
      domain: "rival.de",
      title: "Rival",
    },
    {
      type: "organic",
      rank_group: 2,
      rank_absolute: 5,
      url: "https://own-domain.de/",
      domain: "own-domain.de",
      title: "Own",
    },
  ];

  function block(entries: unknown) {
    return {
      type: "compare_sites",
      rank_group: 1,
      rank_absolute: 4,
      page: 1,
      position: "left",
      title: "Weitere Websites",
      items: entries,
    };
  }

  function serp(rows: unknown[]) {
    return { tasks: [{ id: "t", tag: "run:1", result: [{ items: rows }] }] };
  }

  function parseEntries(entries: unknown) {
    return parseSerpPayload(serp([block(entries)]));
  }

  it("takes a direct link's domain from the url, not from the API field", () => {
    const url = "https://WWW.Own-Domain.de/?pk_campaign=GoogleBusiness";
    const parsed = parseEntries([
      element({ title: "Own Site", url, domain: "something-else.de" }),
    ]);

    expect(parsed.features).toEqual(["compare_sites"]);
    expect(parsed.featureItems).toEqual([
      {
        type: "compare_sites",
        rank: 1,
        domain: OWN_DOMAIN,
        url,
        title: "Own Site",
        blockRankAbsolute: 4,
        rating: null,
        phone: null,
        cid: null,
        source: "www.example-studio.de",
      },
    ]);
  });

  it("recognises the own entry behind an unresolved goto through its source", () => {
    const parsed = parseEntries([
      element({ url: GOTO, domain: "google.com", source: "own-domain.de" }),
    ]);

    expect(parsed.featureItems[0]!.domain).toBe(OWN_DOMAIN);
    expect(buildFeatureOwnership(parsed.featureItems, OWN_DOMAIN)).toEqual({
      compare_sites: "owned",
    });
  });

  it.each([
    ["truncated", "www.a-very-long-studio-na…"],
    ["missing", undefined],
  ])(
    "gives no domain for an unresolved goto with a %s source",
    (_label, source) => {
      const parsed = parseEntries([
        element({ url: GOTO, domain: "google.com", source }),
      ]);

      expect(parsed.featureItems[0]!.domain).toBeNull();
      expect(parsed.featureItems[0]!.source).toBe(source ?? null);
    },
  );

  it("takes the domain of the resolved link once the goto is resolved", () => {
    const direct = "https://www.resolved-studio.de/start?x=1";
    const { payload } = applyGotoResolutions(
      serp([
        block([
          element({
            url: GOTO,
            domain: "google.com",
            source: "other-label.de",
          }),
        ]),
      ]),
      new Map([[GOTO, direct]]),
    );

    const [item] = parseSerpPayload(payload).featureItems;

    expect(item!.domain).toBe("resolved-studio.de");
    expect(item!.url).toBe(direct);
  });

  it("keeps a Google search entry without a domain", () => {
    const url = "https://www.google.com/search?q=studio+b";
    const parsed = parseEntries([
      element({
        title: "Studio B",
        url,
        domain: "www.google.com",
        source: "Keine Website gefunden",
      }),
    ]);

    expect(parsed.featureItems).toHaveLength(1);
    expect(parsed.featureItems[0]).toMatchObject({
      title: "Studio B",
      url,
      domain: null,
      source: "Keine Website gefunden",
    });
    expect(buildFeatureOwnership(parsed.featureItems, OWN_DOMAIN)).toEqual({
      compare_sites: "present",
    });
  });

  it("numbers seven entries 1 to 7 and stamps the block's page position", () => {
    const parsed = parseEntries(
      Array.from({ length: 7 }, (_, i) =>
        element({ title: `Studio ${i}`, url: `https://studio-${i}.de/` }),
      ),
    );

    expect(parsed.featureItems.map((item) => item.rank)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(parsed.featureItems.map((item) => item.blockRankAbsolute)).toEqual(
      Array(7).fill(4),
    );
  });

  it("keeps later spots stable when elements are dropped", () => {
    const parsed = parseEntries([
      element({ title: "One" }),
      "not a record",
      element({ title: undefined }),
      element({ title: "Four" }),
      null,
      element({ title: "Six", url: undefined, source: undefined }),
    ]);

    expect(parsed.featureItems.map((item) => [item.title, item.rank])).toEqual([
      ["One", 1],
      ["Four", 4],
      ["Six", 6],
    ]);
    expect(parsed.featureItems[2]).toMatchObject({
      url: null,
      domain: null,
      source: null,
    });
  });

  it.each([
    ["missing", undefined],
    ["not an array", { title: "x" }],
  ])("sets the flag but no entries when items is %s", (_label, entries) => {
    const parsed = parseEntries(entries);

    expect(parsed.features).toEqual(["compare_sites"]);
    expect(parsed.featureItems).toEqual([]);
  });

  it("stores a null block position when the block has none", () => {
    const parsed = parseSerpPayload(
      serp([{ type: "compare_sites", items: [element()] }]),
    );

    expect(parsed.featureItems[0]!.blockRankAbsolute).toBeNull();
  });

  it("reports neither flag nor entries without the block", () => {
    const parsed = parseSerpPayload(serp(organicResults));

    expect(parsed.features).not.toContain("compare_sites");
    expect(parsed.featureItems).toEqual([]);
  });

  it("leaves the organic results byte-identical", () => {
    const without = parseSerpPayload(serp(organicResults));
    const withBlock = parseSerpPayload(
      serp([organicResults[0], block([element()]), organicResults[1]]),
    );

    expect(withBlock.featureItems).toHaveLength(1);
    expect(withBlock.items).toEqual(without.items);
    expect(JSON.stringify(withBlock.items)).toBe(JSON.stringify(without.items));
    expect(withBlock.resultCount).toBe(without.resultCount);
  });
});

describe("compareSitesDomain", () => {
  const goto = "https://google.com/goto?url=CAESabc";

  it.each<[string, Record<string, unknown>, string | null]>([
    [
      "direct link",
      { url: "http://WWW.Studio-A.de/x?y=1", domain: "wrong.de" },
      "studio-a.de",
    ],
    [
      "direct link keeps other subdomains",
      { url: "https://shop.studio-a.de/" },
      "shop.studio-a.de",
    ],
    [
      "/url with q",
      { url: "https://www.google.com/url?q=https://WWW.Studio-A.de/x" },
      "studio-a.de",
    ],
    [
      "/url with url",
      { url: "https://google.de/url?url=https%3A%2F%2Fstudio-b.de%2F" },
      "studio-b.de",
    ],
    [
      "/url with an unparsable q and a usable url",
      { url: "https://google.de/url?q=studio&url=https://studio-b.de/" },
      "studio-b.de",
    ],
    [
      "/url with neither",
      { url: "https://google.com/url?sa=t", source: "studio-a.de" },
      null,
    ],
    [
      "/url pointing at Google",
      { url: "https://google.com/url?q=https://sites.google.com/view/x" },
      null,
    ],
    [
      "other Google path",
      { url: "https://www.google.com/maps/place/x", source: "studio-a.de" },
      null,
    ],
    [
      "search, whatever the source says",
      { url: "https://google.com/search?q=x", source: "studio-a.de" },
      null,
    ],
    ["Google country domain", { url: "https://www.google.co.uk/" }, null],
    ["two-part Google ending", { url: "https://google.com.au/maps" }, null],
    [
      "Google-owned subdomain",
      { url: "https://sites.google.com/view/studio" },
      null,
    ],
    [
      "google as a subdomain label",
      { url: "https://google.example.com/" },
      "google.example.com",
    ],
    [
      "a host that only ends in google",
      { url: "https://notgoogle.de/" },
      "notgoogle.de",
    ],
    ["missing url", { source: "studio-a.de" }, null],
    ["invalid url", { url: "not a url", source: "studio-a.de" }, null],
    ["empty hostname", { url: "mailto:hi@studio-a.de" }, null],
    [
      "relative goto",
      { url: "/goto?url=CAESabc", source: "studio-a.de" },
      "studio-a.de",
    ],
    [
      "upper case and www in source",
      { url: goto, source: "  WWW.Studio-A.DE " },
      "studio-a.de",
    ],
    ["Google host as source", { url: goto, source: "www.google.com" }, null],
    [
      "free text as source",
      { url: goto, source: "Keine Website gefunden" },
      null,
    ],
    ["truncated source", { url: goto, source: "www.studio-a.d…" }, null],
  ])("%s", (_label, entry, expected) => {
    expect(compareSitesDomain(entry)).toBe(expected);
  });
});
