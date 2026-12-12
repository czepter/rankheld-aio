import { describe, expect, it } from "vitest";

import { BACKLINK_TABLE_LIMITS } from "~~/shared/utils/backlink-table-limits";
import {
  countDomainConditions,
  countLinkConditions,
  countPageConditions,
} from "~~/shared/utils/backlink-table-filters";

import {
  buildBacklinkDomainsRequest,
  buildBacklinkLinksRequest,
  buildBacklinkPagesRequest,
  requestConditionCount,
  rootDomainPattern,
  sourceDomainVariants,
} from "../backlink-tables-request";

const target = (scope: "subdomains" | "domain" | "url" = "subdomains") => ({
  host: "example.com",
  path: scope === "url" ? "/a" : "",
  scope,
  ...(scope === "url" ? { address: "https://www.example.com/a?x=1" } : {}),
});

const linksBase = {
  target: target(),
  mode: "one_per_domain" as const,
  sort: { key: "sourceDomainRank" as const, dir: "desc" as const },
  filters: {},
  includeSpam: true,
  offset: 0,
  limit: 50,
};

/** The pattern as the provider's partial matcher reads it: `(?i)` is the case flag. */
function partial(pattern: string, value: string): boolean {
  const insensitive = pattern.startsWith("(?i)");
  const source = insensitive ? pattern.slice(4) : pattern;
  return new RegExp(source, insensitive ? "i" : "").test(value);
}

describe("buildBacklinkLinksRequest", () => {
  it("asks one link per domain, sorted, at the page's offset and size", () => {
    const request = buildBacklinkLinksRequest({
      ...linksBase,
      includeSpam: false,
      offset: 100,
      limit: 100,
    });
    expect(request).toEqual({
      target: "example.com",
      mode: "one_per_domain",
      include_subdomains: true,
      backlinks_status_type: "all",
      filters: ["backlink_spam_score", "<", 40],
      order_by: ["domain_from_rank,desc", "url_from,asc", "url_to,asc"],
      limit: 100,
      offset: 100,
      rank_scale: "one_hundred",
    });
  });

  it("sends the address of a url scope as typed and no include_subdomains", () => {
    const request = buildBacklinkLinksRequest({
      ...linksBase,
      target: target("url"),
    });
    expect(request.target).toBe("https://www.example.com/a?x=1");
    expect(request).not.toHaveProperty("include_subdomains");
  });

  it("maps every filter to one condition, joined by and", () => {
    const request = buildBacklinkLinksRequest({
      ...linksBase,
      includeSpam: false,
      filters: {
        include: ["Shop"],
        exclude: ["forum"],
        sourceDomainRank: { min: 10, max: 90 },
        linkAuthority: { min: 5 },
        spamScore: { max: 30 },
        follow: "follow",
        hideBroken: true,
        hideLost: true,
      },
    });
    expect(request.backlinks_status_type).toBe("live");
    expect(request.filters).toEqual([
      ["backlink_spam_score", "<", 40],
      "and",
      ["url_from", "regex", "(?i)shop"],
      "and",
      ["url_from", "not_regex", "(?i)forum"],
      "and",
      ["domain_from_rank", ">=", 10],
      "and",
      ["domain_from_rank", "<=", 90],
      "and",
      ["page_from_rank", ">=", 5],
      "and",
      ["backlink_spam_score", "<=", 30],
      "and",
      ["dofollow", "=", true],
      "and",
      ["is_broken", "=", false],
    ]);
  });

  it("lists every link of one domain, under both spellings of an international name", () => {
    const one = buildBacklinkLinksRequest({
      ...linksBase,
      sourceDomain: "blog.example.org",
    });
    expect(one.mode).toBe("as_is");
    expect(one.filters).toEqual(["domain_from", "=", "blog.example.org"]);
    const intl = buildBacklinkLinksRequest({
      ...linksBase,
      sourceDomain: "xn--mller-kva.de",
    });
    expect(intl.filters).toEqual([
      "domain_from",
      "in",
      ["xn--mller-kva.de", "müller.de"],
    ]);
    expect(sourceDomainVariants("example.org")).toEqual(["example.org"]);
  });

  it("chains a block by the token with the same parameters", () => {
    const first = buildBacklinkLinksRequest({ ...linksBase, limit: 500 });
    const next = buildBacklinkLinksRequest({
      ...linksBase,
      limit: 500,
      searchAfterToken: "tok",
    });
    expect({ ...next, search_after_token: undefined }).toEqual({
      ...first,
      search_after_token: undefined,
    });
    expect(next.search_after_token).toBe("tok");
  });

  it("is deterministic: the same filters in any order are one request", () => {
    const a = buildBacklinkLinksRequest({
      ...linksBase,
      filters: { include: ["b", "a", "A"] },
    });
    const b = buildBacklinkLinksRequest({
      ...linksBase,
      filters: { include: ["a", "b"] },
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("matches a term as a partial, case-insensitive text with every special character escaped", () => {
    const request = buildBacklinkLinksRequest({
      ...linksBase,
      filters: { include: ["a.b/c?d"] },
    });
    const pattern = (request.filters as string[])[2] as string;
    expect(partial(pattern, "https://x.test/pre/A.B/C?D/post")).toBe(true);
    expect(partial(pattern, "https://x.test/axb/c?d")).toBe(false);
  });

  it("counts the same conditions as the shared counter", () => {
    const filters = {
      include: ["a", "b"],
      exclude: ["c"],
      sourceDomainRank: { min: 1, max: 2 },
      follow: "nofollow" as const,
      hideBroken: true,
      hideLost: true,
    };
    for (const includeSpam of [true, false]) {
      for (const sourceDomain of [undefined, "x.org"]) {
        const request = buildBacklinkLinksRequest({
          ...linksBase,
          includeSpam,
          sourceDomain,
          filters,
        });
        expect(requestConditionCount(request)).toBe(
          countLinkConditions(filters, {
            includeSpam,
            sourceDomain: sourceDomain !== undefined,
          }),
        );
      }
    }
  });

  it("stays within the provider's eight conditions at the filter limits", () => {
    expect(BACKLINK_TABLE_LIMITS.maxFilterConditions).toBe(8);
  });
});

describe("conditions for a referring domain, international names and exclusions", () => {
  it("matches a main domain and every host below it, and nothing that only ends like it", () => {
    const pattern = rootDomainPattern("semrush.com");
    expect(pattern).toBe("(?i)^(?:.+\\.)?(?:semrush\\.com)$");
    for (const host of [
      "semrush.com",
      "blog.semrush.com",
      "de.blog.Semrush.com",
    ]) {
      expect(partial(pattern, host), host).toBe(true);
    }
    for (const host of ["notsemrush.com", "semrush.com.evil.org"]) {
      expect(partial(pattern, host), host).toBe(false);
    }
  });

  it("takes both spellings of an international main domain, in one condition", () => {
    const request = buildBacklinkLinksRequest({
      ...linksBase,
      sourceRootDomain: "xn--mller-kva.de",
    });
    expect(request.mode).toBe("as_is");
    expect(requestConditionCount(request)).toBe(1);
    const pattern = (request.filters as string[])[2]!;
    expect(partial(pattern, "shop.müller.de")).toBe(true);
    expect(partial(pattern, "shop.xn--mller-kva.de")).toBe(true);
    expect(partial(pattern, "muller.de")).toBe(false);
  });

  it("adds the xn-- form of an international term to the same condition", () => {
    const links = buildBacklinkLinksRequest({
      ...linksBase,
      filters: { include: ["müller.de"] },
    });
    expect(requestConditionCount(links)).toBe(1);
    const address = (links.filters as string[])[2]!;
    expect(partial(address, "https://xn--mller-kva.de/x")).toBe(true);
    expect(partial(address, "https://müller.de/x")).toBe(true);
    const domains = buildBacklinkDomainsRequest({
      target: target(),
      sort: { key: "rank", dir: "desc" },
      filters: { exclude: ["müller"] },
      includeSpam: true,
      offset: 0,
      limit: 50,
    });
    expect((domains.filters as string[])[1]).toBe("not_regex");
    expect(partial((domains.filters as string[])[2]!, "xn--mller-kva.de")).toBe(
      true,
    );
  });

  it("puts ten exclusions into one not_regex", () => {
    const exclude = Array.from({ length: 10 }, (_, i) => `term${i}`);
    for (const request of [
      buildBacklinkLinksRequest({ ...linksBase, filters: { exclude } }),
      buildBacklinkDomainsRequest({
        target: target(),
        sort: { key: "rank", dir: "desc" },
        filters: { exclude },
        includeSpam: true,
        offset: 0,
        limit: 50,
      }),
    ]) {
      expect(requestConditionCount(request)).toBe(1);
      const pattern = (request.filters as string[])[2]!;
      for (const term of exclude) {
        expect(partial(pattern, `a-${term}-b`)).toBe(true);
      }
    }
    expect(countLinkConditions({ exclude }, { includeSpam: true })).toBe(1);
    expect(countDomainConditions({ exclude }, { includeSpam: true })).toBe(1);
  });

  it("breaks every tie by the row's own address", () => {
    const pages = buildBacklinkPagesRequest({
      target: target(),
      sort: { key: "rank", dir: "asc" },
      filters: {},
      includeSpam: true,
      offset: 0,
      limit: 50,
    });
    expect(pages.order_by).toEqual(["page_summary.rank,asc", "page,asc"]);
  });
});

describe("buildBacklinkDomainsRequest", () => {
  const base = {
    target: target(),
    sort: { key: "backlinks" as const, dir: "desc" as const },
    filters: {},
    includeSpam: true,
    offset: 0,
    limit: 50,
  };

  it("filters the domains and narrows the links by the spam switch", () => {
    const request = buildBacklinkDomainsRequest({
      ...base,
      includeSpam: false,
      filters: {
        include: ["shop"],
        rank: { min: 20 },
        backlinks: { min: 2 },
      },
    });
    expect(request).toEqual({
      target: "example.com",
      include_subdomains: true,
      filters: [
        ["domain", "regex", "(?i)shop"],
        "and",
        ["rank", ">=", 20],
        "and",
        ["backlinks", ">=", 2],
      ],
      backlinks_filters: ["backlink_spam_score", "<", 40],
      order_by: ["backlinks,desc", "domain,asc"],
      limit: 50,
      offset: 0,
      rank_scale: "one_hundred",
    });
  });

  it("matches a domain term as a partial text", () => {
    const request = buildBacklinkDomainsRequest({
      ...base,
      filters: { include: ["my-shop.de"] },
    });
    const pattern = (request.filters as string[])[2] as string;
    expect(partial(pattern, "www.My-Shop.de")).toBe(true);
    expect(partial(pattern, "my-shopxde")).toBe(false);
  });

  it("counts the same conditions as the shared counter", () => {
    const filters = { include: ["a"], exclude: ["b"], rank: { min: 1 } };
    for (const includeSpam of [true, false]) {
      expect(
        requestConditionCount(
          buildBacklinkDomainsRequest({ ...base, includeSpam, filters }),
        ),
      ).toBe(countDomainConditions(filters, { includeSpam }));
    }
  });
});

describe("buildBacklinkPagesRequest", () => {
  const base = {
    target: target(),
    sort: { key: "backlinks" as const, dir: "desc" as const },
    filters: {},
    includeSpam: true,
    offset: 0,
    limit: 50,
  };

  it("lists only pages that have a link, and asks the status of broken ones", () => {
    const request = buildBacklinkPagesRequest({
      ...base,
      filters: { onlyBroken: true, search: "Blog" },
    });
    expect(request.filters).toEqual([
      ["page_summary.backlinks", ">=", 1],
      "and",
      ["page", "regex", "(?i)blog"],
      "and",
      ["status_code", ">=", 400],
    ]);
    expect(request.include_subdomains).toBe(true);
  });

  it("counts the same conditions as the shared counter", () => {
    const filters = {
      search: "x",
      backlinks: { min: 3 },
      onlyBroken: true,
    };
    for (const includeSpam of [true, false]) {
      expect(
        requestConditionCount(
          buildBacklinkPagesRequest({ ...base, includeSpam, filters }),
        ),
      ).toBe(countPageConditions(filters, { includeSpam }));
    }
    expect(requestConditionCount(buildBacklinkPagesRequest({ ...base }))).toBe(
      countPageConditions({}, { includeSpam: true }),
    );
  });
});
