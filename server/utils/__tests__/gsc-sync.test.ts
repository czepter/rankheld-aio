import { describe, expect, it } from "vitest";

import { findMatchingGscSite, gscPropertyType } from "#server/utils/gsc-sync";

const verified = (siteUrl: string) => ({
  siteUrl,
  permissionLevel: "siteOwner",
});

describe("findMatchingGscSite", () => {
  it("matches an exact url-prefix property by hostname", () => {
    const sites = [
      verified("https://other.com/"),
      verified("https://example.com/"),
    ];
    expect(findMatchingGscSite(sites, "https://example.com")?.siteUrl).toBe(
      "https://example.com/",
    );
  });

  it("ignores a leading www. on both sides", () => {
    const sites = [verified("https://www.example.com/")];
    expect(findMatchingGscSite(sites, "https://example.com")?.siteUrl).toBe(
      "https://www.example.com/",
    );
  });

  it("matches a domain property (sc-domain:) by host", () => {
    const sites = [verified("sc-domain:example.com")];
    expect(findMatchingGscSite(sites, "https://www.example.com")?.siteUrl).toBe(
      "sc-domain:example.com",
    );
  });

  it("prefers a matching domain property over a matching url-prefix property", () => {
    const sites = [
      verified("https://example.com/"),
      verified("sc-domain:example.com"),
    ];

    expect(findMatchingGscSite(sites, "https://example.com")?.siteUrl).toBe(
      "sc-domain:example.com",
    );
  });

  it("falls back to a parent domain for a subdomain project", () => {
    const sites = [verified("sc-domain:example.com")];
    expect(
      findMatchingGscSite(sites, "https://blog.example.com")?.siteUrl,
    ).toBe("sc-domain:example.com");
  });

  it("prefers a parent domain property over a parent url-prefix property", () => {
    const sites = [
      verified("https://example.com/"),
      verified("sc-domain:example.com"),
    ];

    expect(
      findMatchingGscSite(sites, "https://blog.example.com")?.siteUrl,
    ).toBe("sc-domain:example.com");
  });

  it("skips unverified sites", () => {
    const sites = [
      {
        siteUrl: "https://example.com/",
        permissionLevel: "siteUnverifiedUser",
      },
    ];
    expect(findMatchingGscSite(sites, "https://example.com")).toBeNull();
  });

  it("returns null when no property matches", () => {
    const sites = [verified("https://other.com/")];
    expect(findMatchingGscSite(sites, "https://example.com")).toBeNull();
  });
});

describe("gscPropertyType", () => {
  it("classifies sc-domain: as domain", () => {
    expect(gscPropertyType("sc-domain:example.com")).toBe("domain");
  });

  it("classifies a URL as url-prefix", () => {
    expect(gscPropertyType("https://example.com/")).toBe("url-prefix");
  });
});
