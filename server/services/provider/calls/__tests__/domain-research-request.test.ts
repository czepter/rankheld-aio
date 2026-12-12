import { describe, expect, it } from "vitest";

import { domainResearchEstimate } from "../domain-research-price";
import { countFilterConditions } from "~~/shared/utils/domain-research-filters";
import {
  addressSearchPattern,
  buildDomainOverviewRequest,
  buildRankedKeywordsRequest,
  buildRelevantPagesRequest,
  longestConditionValue,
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

/**
 * Whether the pattern accepts a ranking address. The provider's `regex` is a
 * PARTIAL match, so the pattern is tested as it is sent, with no wrapper: it
 * has to carry its own anchors. A leading `(?i)` is the flag of the flavour.
 */
/** Conditions in a `filters` array: one is sent as it is, several joined by "and". */
const conditionsIn = (filters: unknown[] | undefined) =>
  filters === undefined
    ? 0
    : typeof filters[0] === "string"
      ? 1
      : (filters.length + 1) / 2;

const matches = (pattern: string | null, url: string) => {
  if (pattern === null) return false;
  const insensitive = pattern.startsWith("(?i)");
  return new RegExp(
    insensitive ? pattern.slice(4) : pattern,
    insensitive ? "i" : "",
  ).test(url);
};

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

  it("anchors every scope pattern, as the provider matches partially", () => {
    for (const target of [
      { host: "example.com", path: "", scope: "domain" },
      { host: "example.com", path: "/blog/", scope: "folder" },
      { host: "example.com", path: "/blog/post", scope: "url" },
      { host: "example.com", path: "/", scope: "url" },
    ] as const) {
      const pattern = scopeAddressPattern(target)!;
      expect(pattern.startsWith("^")).toBe(true);
      expect(pattern.endsWith("$")).toBe(true);
    }
  });

  it("does not leak a sibling folder, a longer page or the whole site", () => {
    const folder = scopeAddressPattern({
      host: "example.com",
      path: "/hochzeit/",
      scope: "folder",
    });
    expect(matches(folder, "https://example.com/hochzeit/")).toBe(true);
    expect(matches(folder, "https://example.com/hochzeit")).toBe(true);
    expect(matches(folder, "https://example.com/hochzeit/a/b")).toBe(true);
    expect(matches(folder, "https://example.com/hochzeit?page=2")).toBe(true);
    expect(matches(folder, "https://example.com/hochzeit/?page=2")).toBe(true);
    expect(matches(folder, "https://example.com/hochzeitsfotos/")).toBe(false);
    expect(matches(folder, "https://example.com/de/hochzeit/")).toBe(false);
    expect(matches(folder, "https://example.com/x?u=/hochzeit/")).toBe(false);

    const url = scopeAddressPattern({
      host: "example.com",
      path: "/blog/post",
      scope: "url",
    });
    expect(matches(url, "https://example.com/blog/post")).toBe(true);
    expect(matches(url, "https://example.com/blog/post/")).toBe(true);
    expect(matches(url, "https://example.com/blog/post?utm=x")).toBe(true);
    expect(matches(url, "https://example.com/blog/post-2")).toBe(false);
    expect(matches(url, "https://example.com/blog/post/kommentare")).toBe(
      false,
    );
    expect(matches(url, "https://example.com/en/blog/post")).toBe(false);

    const root = scopeAddressPattern({
      host: "example.com",
      path: "/",
      scope: "url",
    });
    expect(matches(root, "https://example.com/")).toBe(true);
    expect(matches(root, "https://www.example.com")).toBe(true);
    expect(matches(root, "https://example.com/?ref=x")).toBe(true);
    expect(matches(root, "https://example.com/blog")).toBe(false);
    expect(matches(root, "https://example.com.evil.org/")).toBe(false);

    const domain = scopeAddressPattern({
      host: "example.com",
      path: "",
      scope: "domain",
    });
    expect(matches(domain, "https://example.com?x=1")).toBe(true);
    expect(matches(domain, "https://example.company/")).toBe(false);
    expect(matches(domain, "https://evil.org/?u=https://example.com/")).toBe(
      false,
    );
  });

  it("finds an address the provider holds percent-encoded or as typed", () => {
    const folder = scopeAddressPattern({
      host: "example.com",
      path: "/b%C3%BCcher",
      scope: "folder",
    });
    expect(matches(folder, "https://example.com/b%C3%BCcher/x")).toBe(true);
    expect(matches(folder, "https://example.com/bücher/x")).toBe(true);
    expect(matches(folder, "https://example.com/bücherei")).toBe(false);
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
      "^https?://(www\\.)?example\\.com/blog([/?#].*)?$",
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

  it("escapes the wildcards of a like pattern in a term", () => {
    const request = buildRankedKeywordsRequest(
      base({ filters: { include: ["a_b"] }, search: "c_d" }),
    );
    expect(request.filters).toEqual([
      ["keyword_data.keyword", "ilike", "%a\\_b%"],
      "and",
      ["keyword_data.keyword", "ilike", "%c\\_d%"],
    ]);
  });

  it("sends equal terms once, however they were typed", () => {
    const request = buildRankedKeywordsRequest(
      base({ filters: { include: ["Hotel", " hotel ", "HOTEL", "%"] } }),
    );
    expect(request.filters).toEqual([
      "keyword_data.keyword",
      "ilike",
      "%hotel%",
    ]);
  });

  it("counts exactly the conditions it sends", () => {
    const cases: [RankedKeywordsParams, number][] = [
      [base(), 0],
      [base({ filters: { include: ["a", "A", " a "] } }), 1],
      [
        base({
          target: { host: "example.com", path: "/x", scope: "folder" },
          filters: {
            include: ["a", "b"],
            exclude: ["c", "%"],
            volume: { min: 1, max: 2 },
            rank: { max: 3 },
          },
          search: "q",
        }),
        8,
      ],
      [base({ search: "%" }), 0],
    ];
    for (const [params, expected] of cases) {
      const sent = buildRankedKeywordsRequest(params).filters;
      const sentCount = conditionsIn(sent);
      const counted = countFilterConditions(
        { ...params.filters, search: params.search },
        params.target.scope,
      );
      expect(sentCount).toBe(expected);
      expect(counted).toBe(expected);
    }
    const pageParams = {
      target: { host: "example.com", path: "", scope: "domain" as const },
      locationCode: 2276,
      languageCode: "de",
      page: 1,
      pageSize: 50,
      filters: { traffic: { min: 1 } },
      search: "%",
    };
    const sent = buildRelevantPagesRequest(pageParams).filters as unknown[];
    expect(conditionsIn(sent)).toBe(
      countFilterConditions(
        { ...pageParams.filters, search: "%" },
        "domain",
        "pages",
      ),
    );
  });

  it("finds the longest value of a condition", () => {
    expect(longestConditionValue({})).toBe(0);
    const request = buildRankedKeywordsRequest(
      base({
        target: {
          host: "example.com",
          path: `/${"a".repeat(990)}`,
          scope: "url",
        },
      }),
    );
    expect(longestConditionValue(request)).toBeGreaterThan(1000);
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
      "(?i)Blog/a\\.b",
    ]);
  });

  describe("address search", () => {
    const addresses = [
      "https://example.com/blog/post",
      "https://example.com/%C3%BCber-uns",
      "https://example.com/über-uns",
      "https://example.com/Blog/Über",
      "https://example.com/rabatt-100%25",
      "https://example.com/a%20b",
    ];
    const found = (search: string) =>
      addresses.filter((url) => matches(addressSearchPattern(search), url));

    it("finds a page whatever the case of the text or of the address", () => {
      expect(found("BLOG")).toEqual([
        "https://example.com/blog/post",
        "https://example.com/Blog/Über",
      ]);
      expect(found("blog/post")).toEqual(["https://example.com/blog/post"]);
    });

    it("finds über and %C3%BCber however the provider writes the address", () => {
      expect(found("über")).toEqual([
        "https://example.com/%C3%BCber-uns",
        "https://example.com/über-uns",
        "https://example.com/Blog/Über",
      ]);
      expect(found("%C3%BCber")).toEqual(found("über"));
      expect(found("%c3%bcber")).toEqual(found("über"));
    });

    it("keeps a percent sign instead of mangling it", () => {
      expect(found("100%")).toEqual(["https://example.com/rabatt-100%25"]);
      expect(found("a b")).toEqual(["https://example.com/a%20b"]);
    });

    it("escapes regular expression characters and has no pattern for blank text", () => {
      expect(addressSearchPattern("a.b+c")).toBe("(?i)a\\.b\\+c");
      expect(addressSearchPattern("   ")).toBeNull();
      expect(addressSearchPattern(undefined)).toBeNull();
    });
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
