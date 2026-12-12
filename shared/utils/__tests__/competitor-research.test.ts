import { describe, expect, it } from "vitest";

import {
  comparableHost,
  isGeneralSite,
  isWithinDomain,
  parseDiscoveryKeywords,
  parseDomainInput,
  parseDomainList,
  parseExcludedDomains,
  parseResultTypes,
} from "../competitor-research";

function error(result: { ok: boolean; code?: string }) {
  return result.ok ? null : result.code;
}

describe("parseDiscoveryKeywords", () => {
  it("normalises, removes duplicates (they count once) and sorts", () => {
    const parsed = parseDiscoveryKeywords(
      "  Wärmepumpe  Kosten \n\nwärmepumpe kosten\nAlpha",
    );
    expect(parsed).toEqual({
      ok: true,
      keywords: ["alpha", "wärmepumpe kosten"],
    });
  });

  it("refuses 0 keywords", () => {
    expect(error(parseDiscoveryKeywords(""))).toBe("invalid_keywords");
    expect(error(parseDiscoveryKeywords(["", "  "]))).toBe("invalid_keywords");
    expect(error(parseDiscoveryKeywords(undefined))).toBe("invalid_keywords");
  });

  it("refuses a tab inside a keyword like any control character", () => {
    expect(error(parseDiscoveryKeywords(["a\tb"]))).toBe("invalid_keyword");
  });

  it("refuses the 101st distinct keyword, accepts 100, and counts duplicates once", () => {
    const hundred = Array.from({ length: 100 }, (_, i) => `keyword ${i}`);
    expect(parseDiscoveryKeywords(hundred).ok).toBe(true);
    expect(
      parseDiscoveryKeywords([...hundred, "keyword 0", "Keyword 1"]).ok,
    ).toBe(true);
    expect(error(parseDiscoveryKeywords([...hundred, "keyword 100"]))).toBe(
      "too_many_keywords",
    );
  });

  it("refuses a keyword of 201 characters and accepts 200", () => {
    expect(parseDiscoveryKeywords(["a".repeat(200)]).ok).toBe(true);
    expect(error(parseDiscoveryKeywords(["a".repeat(201)]))).toBe(
      "keyword_too_long",
    );
  });

  it("refuses control characters and lone surrogates before any call", () => {
    expect(error(parseDiscoveryKeywords(["ok", "bad\u0000word"]))).toBe(
      "invalid_keyword",
    );
    expect(error(parseDiscoveryKeywords(["bad\ud83dword"]))).toBe(
      "invalid_keyword",
    );
  });

  it("refuses what is not text", () => {
    expect(error(parseDiscoveryKeywords([1, 2]))).toBe("invalid_keywords");
  });
});

describe("parseResultTypes", () => {
  it("defaults to organic and local pack, sorted", () => {
    expect(parseResultTypes(undefined)).toEqual({
      ok: true,
      types: ["local_pack", "organic"],
    });
  });

  it("needs at least one, knows four, keeps them distinct", () => {
    expect(error(parseResultTypes([]))).toBe("invalid_result_types");
    expect(error(parseResultTypes(["organic", "images"]))).toBe(
      "invalid_result_types",
    );
    expect(parseResultTypes(["paid", "organic", "paid"])).toEqual({
      ok: true,
      types: ["organic", "paid"],
    });
  });
});

describe("parseDomainInput", () => {
  it("is the parsed host, www removed, international names in ASCII", () => {
    expect(parseDomainInput("https://www.Rivale.de/")).toEqual({
      ok: true,
      host: "rivale.de",
    });
    expect(parseDomainInput("Bücher.de")).toEqual({
      ok: true,
      host: "xn--bcher-kva.de",
    });
  });

  it("refuses a path instead of cutting it, and what the parser refuses", () => {
    expect(parseDomainInput("rivale.de/blog/")).toEqual({
      ok: false,
      reason: "has_path",
    });
    expect(parseDomainInput("192.168.0.1")).toEqual({
      ok: false,
      reason: "ip_address",
    });
    expect(parseDomainInput("localhost")).toEqual({
      ok: false,
      reason: "invalid_domain",
    });
    expect(parseDomainInput("a\u0000.de")).toEqual({
      ok: false,
      reason: "invalid_domain",
    });
    expect(parseDomainInput(3)).toEqual({ ok: false, reason: "empty" });
  });
});

describe("isGeneralSite", () => {
  it("marks directories and platforms, on every country domain for the big names", () => {
    for (const host of [
      "reddit.com",
      "www.facebook.com",
      "google.de",
      "maps.google.co.uk",
      "ebay.fr",
      "amazon.com.au",
    ]) {
      expect(isGeneralSite(host), host).toBe(true);
    }
    for (const host of ["rivale.de", "googleish.de", "myebay-shop.de"]) {
      expect(isGeneralSite(host), host).toBe(false);
    }
  });
});

describe("comparing domains", () => {
  it("treats umlaut and punycode spellings, case and www as one domain", () => {
    expect(comparableHost("BÜCHER.de")).toBe("xn--bcher-kva.de");
    expect(comparableHost("xn--bcher-kva.de")).toBe("xn--bcher-kva.de");
    expect(comparableHost("www.bücher.de")).toBe("xn--bcher-kva.de");
    expect(isWithinDomain("shop.bücher.de", "xn--bcher-kva.de")).toBe(true);
    expect(isWithinDomain("notbücher.de", "bücher.de")).toBe(false);
  });
});

describe("parseExcludedDomains", () => {
  it("accepts 50 distinct domains and refuses the 51st", () => {
    const fifty = Array.from({ length: 50 }, (_, i) => `site${i}.de`);
    expect(parseExcludedDomains(fifty).ok).toBe(true);
    const parsed = parseExcludedDomains([...fifty, "site50.de"]);
    expect(error(parsed)).toBe("too_many_excluded_domains");
    // the same domain in two spellings counts once
    expect(parseExcludedDomains([...fifty, "WWW.site1.de"]).ok).toBe(true);
  });

  it("refuses an invalid entry with its reason", () => {
    const parsed = parseExcludedDomains(["good.de", "exa mple.com"]);
    expect(parsed).toMatchObject({
      ok: false,
      code: "invalid_excluded_domain",
      data: { reason: "invalid_domain" },
    });
  });

  it("is empty when nothing is excluded", () => {
    expect(parseExcludedDomains(undefined)).toEqual({ ok: true, hosts: [] });
  });
});

describe("parseDomainList", () => {
  const options = {
    max: 3,
    min: 1,
    tooManyCode: "too_many",
    tooManyMessage: "too many",
    invalidCode: "bad",
  };
  it("needs at least the minimum, counts duplicates once, refuses more than the maximum", () => {
    expect(error(parseDomainList([], options))).toBe("bad");
    expect(
      parseDomainList(["a.de", "www.a.de", "b.de", "c.de"], options),
    ).toEqual({
      ok: true,
      hosts: ["a.de", "b.de", "c.de"],
    });
    expect(
      error(parseDomainList(["a.de", "b.de", "c.de", "d.de"], options)),
    ).toBe("too_many");
  });
});
