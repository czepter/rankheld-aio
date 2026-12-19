import { describe, expect, it } from "vitest";

import { bingHostOf, matchBingSite } from "#server/utils/bing-site-match";
import { bingConnectBodySchema } from "#server/utils/bing-connect-input";

const site = (siteUrl: string, verified = true) => ({ siteUrl, verified });

describe("bingHostOf", () => {
  it("drops scheme, www, path and case", () => {
    expect(bingHostOf("https://WWW.Example.com/blog/")).toBe("example.com");
    expect(bingHostOf("http://example.com")).toBe("example.com");
  });

  it("accepts a bare host", () => {
    expect(bingHostOf("www.example.com")).toBe("example.com");
  });
});

describe("matchBingSite", () => {
  it("matches across scheme, www and trailing slash", () => {
    const sites = [site("http://www.example.com/")];
    expect(matchBingSite(sites, "https://example.com")?.siteUrl).toBe(
      "http://www.example.com/",
    );
  });

  it("prefers https and the root path among equal hosts", () => {
    const sites = [
      site("http://example.com/"),
      site("https://example.com/blog/"),
      site("https://www.example.com/"),
    ];
    expect(matchBingSite(sites, "https://example.com/")?.siteUrl).toBe(
      "https://www.example.com/",
    );
  });

  it("skips unverified sites", () => {
    const sites = [site("https://example.com/", false)];
    expect(matchBingSite(sites, "https://example.com/")).toBeNull();
  });

  it("falls back to a verified parent host", () => {
    const sites = [site("https://example.com/")];
    expect(matchBingSite(sites, "https://shop.example.com/")?.siteUrl).toBe(
      "https://example.com/",
    );
  });

  it("does not match a host that only ends in the same letters", () => {
    const sites = [site("https://ample.com/")];
    expect(matchBingSite(sites, "https://example.com/")).toBeNull();
  });

  it("returns null without candidates", () => {
    expect(matchBingSite([], "https://example.com/")).toBeNull();
  });
});

describe("bingConnectBodySchema", () => {
  it("accepts a connection id and a site url", () => {
    const parsed = bingConnectBodySchema.safeParse({
      bingConnectionId: 3,
      siteUrl: " https://example.com/ ",
      reconnect: true,
    });
    expect(parsed.success && parsed.data.siteUrl).toBe("https://example.com/");
  });

  it("rejects unknown keys, empty urls and bad ids", () => {
    expect(
      bingConnectBodySchema.safeParse({
        bingConnectionId: 3,
        siteUrl: "https://example.com/",
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      bingConnectBodySchema.safeParse({ bingConnectionId: 3, siteUrl: " " })
        .success,
    ).toBe(false);
    expect(
      bingConnectBodySchema.safeParse({
        bingConnectionId: 0,
        siteUrl: "https://example.com/",
      }).success,
    ).toBe(false);
  });
});
