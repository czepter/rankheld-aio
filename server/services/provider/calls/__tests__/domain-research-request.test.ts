import { describe, expect, it } from "vitest";

import { domainResearchEstimate } from "../domain-research-price";
import {
  buildDomainOverviewRequest,
  buildRankedKeywordsRequest,
  buildRelevantPagesRequest,
  scopeAddressPattern,
  type DomainRequestTarget,
  type RankedKeywordsParams,
} from "../domain-research-request";

const subdomains: DomainRequestTarget = {
  host: "example.com",
  path: "",
  scope: "subdomains",
};

const base = (
  over: Partial<RankedKeywordsParams> = {},
): RankedKeywordsParams => ({
  target: subdomains,
  locationCode: 2276,
  languageCode: "de",
  page: 1,
  pageSize: 50,
  ...over,
});

/** Whether the pattern, read as a full match, accepts a ranking address. */
const matches = (pattern: string | null, url: string) =>
  pattern !== null && new RegExp(`^(?:${pattern})$`).test(url);

describe("scope mapping", () => {
  it("sends no address condition for subdomains", () => {
    expect(scopeAddressPattern(subdomains)).toBeNull();
    const request = buildRankedKeywordsRequest(base());
    expect(request.target).toBe("example.com");
    expect(request).not.toHaveProperty("filters");
  });

  it("restricts domain to the host, with and without www, never a subdomain", () => {
    const pattern = scopeAddressPattern({ ...subdomains, scope: "domain" });
    expect(matches(pattern, "https://example.com/")).toBe(true);
    expect(matches(pattern, "https://www.example.com/blog/x")).toBe(true);
    expect(matches(pattern, "http://example.com")).toBe(true);
    expect(matches(pattern, "https://shop.example.com/")).toBe(false);
    expect(matches(pattern, "https://example.com.evil.org/")).toBe(false);
    expect(matches(pattern, "https://notexample.com/")).toBe(false);
  });

  it("restricts folder to the path and everything below, not a sibling", () => {
    const pattern = scopeAddressPattern({
      host: "example.com",
      path: "/blog/",
      scope: "folder",
    });
    expect(matches(pattern, "https://example.com/blog")).toBe(true);
    expect(matches(pattern, "https://www.example.com/blog/")).toBe(true);
    expect(matches(pattern, "https://example.com/blog/post/1")).toBe(true);
    expect(matches(pattern, "https://example.com/blog-post")).toBe(false);
    expect(matches(pattern, "https://example.com/shop/blog/")).toBe(false);
    expect(matches(pattern, "https://shop.example.com/blog/")).toBe(false);
  });

  it("restricts url to exactly that address", () => {
    const pattern = scopeAddressPattern({
      host: "example.com",
      path: "/blog/post",
      scope: "url",
    });
    expect(matches(pattern, "https://example.com/blog/post")).toBe(true);
    expect(matches(pattern, "https://www.example.com/blog/post/")).toBe(true);
    expect(matches(pattern, "https://example.com/blog/post/2")).toBe(false);
    expect(matches(pattern, "https://example.com/blog")).toBe(false);
    const home = scopeAddressPattern({
      host: "example.com",
      path: "/",
      scope: "url",
    });
    expect(matches(home, "https://example.com/")).toBe(true);
    expect(matches(home, "https://example.com")).toBe(true);
    expect(matches(home, "https://example.com/blog")).toBe(false);
  });

  it("escapes the host and the path", () => {
    const pattern = scopeAddressPattern({
      host: "a-b.example.com",
      path: "/a.b(c)/",
      scope: "folder",
    });
    expect(matches(pattern, "https://a-b.example.com/a.b(c)/x")).toBe(true);
    expect(matches(pattern, "https://a-b.example.com/aXb(c)/x")).toBe(false);
    expect(matches(pattern, "https://aXb.example.com/a.b(c)/x")).toBe(false);
  });

  it("puts the scope into the request as one condition on the ranking address", () => {
    const request = buildRankedKeywordsRequest(
      base({
        target: { host: "example.com", path: "/blog/", scope: "folder" },
      }),
    );
    expect(request.target).toBe("example.com");
    expect(request.filters).toEqual([
      "ranked_serp_element.serp_item.url",
      "regex",
      "https?://(www\\.)?example\\.com/blog(/.*)?",
    ]);
  });
});

describe("ranked keywords request", () => {
  it("asks for organic rows of the market, sorted by traffic, first page", () => {
    expect(buildRankedKeywordsRequest(base())).toEqual({
      target: "example.com",
      location_code: 2276,
      language_code: "de",
      item_types: ["organic"],
      order_by: ["ranked_serp_element.serp_item.etv,desc"],
      limit: 50,
      offset: 0,
    });
  });

  it("keeps the case of the language code", () => {
    expect(
      buildRankedKeywordsRequest(base({ languageCode: "zh-TW" })).language_code,
    ).toBe("zh-TW");
  });

  it("pages by offset", () => {
    const request = buildRankedKeywordsRequest(
      base({ page: 3, pageSize: 100 }),
    );
    expect(request.limit).toBe(100);
    expect(request.offset).toBe(200);
  });

  it.each([
    ["traffic", "ranked_serp_element.serp_item.etv"],
    ["rank", "ranked_serp_element.serp_item.rank_group"],
    ["volume", "keyword_data.keyword_info.search_volume"],
    ["difficulty", "keyword_data.keyword_properties.keyword_difficulty"],
    ["cpc", "keyword_data.keyword_info.cpc"],
  ] as const)("sorts by %s at the provider", (key, field) => {
    expect(
      buildRankedKeywordsRequest(base({ sort: { key, dir: "asc" } })).order_by,
    ).toEqual([`${field},asc`]);
  });

  it("combines every filter with and, in a fixed order", () => {
    const request = buildRankedKeywordsRequest(
      base({
        filters: {
          include: ["Hotel", "jena"],
          exclude: ["gutschein"],
          volume: { min: 100 },
          rank: { max: 10 },
          cpc: { min: 0, max: 2 },
          traffic: { min: 5 },
          difficulty: { max: 60 },
        },
        search: "  Preis % ",
      }),
    );
    expect(request.filters).toEqual([
      ["keyword_data.keyword", "ilike", "%hotel%"],
      "and",
      ["keyword_data.keyword", "ilike", "%jena%"],
      "and",
      ["keyword_data.keyword", "not_ilike", "%gutschein%"],
      "and",
      ["keyword_data.keyword", "ilike", "%preis%"],
      "and",
      ["ranked_serp_element.serp_item.etv", ">=", 5],
      "and",
      ["keyword_data.keyword_info.search_volume", ">=", 100],
      "and",
      ["keyword_data.keyword_info.cpc", ">=", 0],
      "and",
      ["keyword_data.keyword_info.cpc", "<=", 2],
      "and",
      ["keyword_data.keyword_properties.keyword_difficulty", "<=", 60],
      "and",
      ["ranked_serp_element.serp_item.rank_group", "<=", 10],
    ]);
  });

  it("builds one request for the same filters in another order", () => {
    const a = buildRankedKeywordsRequest(
      base({ filters: { include: ["b", "a", "A"] } }),
    );
    const b = buildRankedKeywordsRequest(
      base({ filters: { include: ["a", "b"] } }),
    );
    expect(a).toEqual(b);
  });

  it("has the scope condition first and counts it with the filters", () => {
    const request = buildRankedKeywordsRequest(
      base({
        target: { host: "example.com", path: "", scope: "domain" },
        filters: { volume: { min: 10 } },
      }),
    );
    const filters = request.filters as unknown[];
    expect(filters).toHaveLength(3);
    expect((filters[0] as string[])[1]).toBe("regex");
    expect(filters[1]).toBe("and");
  });
});

describe("relevant pages request", () => {
  const pages = (over = {}) => ({
    target: subdomains,
    locationCode: 2276,
    languageCode: "de",
    page: 1,
    pageSize: 50,
    ...over,
  });

  it("sorts by traffic at the provider and filters ranges", () => {
    expect(
      buildRelevantPagesRequest(
        pages({
          sort: { key: "keywordCount", dir: "desc" },
          filters: { traffic: { min: 10 }, keywordCount: { max: 500 } },
        }),
      ),
    ).toEqual({
      target: "example.com",
      location_code: 2276,
      language_code: "de",
      item_types: ["organic"],
      filters: [
        ["metrics.organic.etv", ">=", 10],
        "and",
        ["metrics.organic.count", "<=", 500],
      ],
      order_by: ["metrics.organic.count,desc"],
      limit: 50,
      offset: 0,
    });
  });

  it("searches the address with a regular expression, as the endpoint has no like", () => {
    const request = buildRelevantPagesRequest(pages({ search: "Blog/a.b" }));
    expect(request.filters).toEqual([
      "page_address",
      "regex",
      ".*blog/a\\.b.*",
    ]);
  });
});

describe("overview request", () => {
  it("is always the host with subdomains, one row", () => {
    expect(
      buildDomainOverviewRequest({
        host: "Example.com",
        locationCode: 2276,
        languageCode: "de",
      }),
    ).toEqual({
      target: "example.com",
      location_code: 2276,
      language_code: "de",
      limit: 1,
    });
  });
});

describe("price", () => {
  it("is one task plus every row at the verified Labs price", () => {
    expect(domainResearchEstimate(1).expectedUsd).toBe(0.01212);
    expect(domainResearchEstimate(50).expectedUsd).toBe(0.018);
    expect(domainResearchEstimate(200).maxUsd).toBe(0.036);
    expect(domainResearchEstimate(50)).toMatchObject({
      units: 1,
      pricesAsOf: "2026-12-11",
    });
  });
});
