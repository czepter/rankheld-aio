import { describe, expect, it } from "vitest";

import { isUrlInProperty, propertyTypeOf } from "../gsc-property-match";

describe("isUrlInProperty", () => {
  describe("domain property", () => {
    const check = (url: string) =>
      isUrlInProperty(url, "sc-domain:example.com", "domain");

    it("accepts the domain, its subdomains and either scheme", () => {
      expect(check("https://example.com/blog/x")).toBe(true);
      expect(check("http://example.com/")).toBe(true);
      expect(check("https://shop.example.com/a")).toBe(true);
      expect(check("https://a.b.example.com/")).toBe(true);
      expect(check("https://EXAMPLE.com/")).toBe(true);
    });

    it("refuses other hosts, lookalikes and non-http URLs", () => {
      expect(check("https://other.example/")).toBe(false);
      expect(check("https://notexample.com/")).toBe(false);
      expect(check("https://example.com.evil.test/")).toBe(false);
      expect(check("ftp://example.com/")).toBe(false);
      expect(check("not a url")).toBe(false);
    });

    it("accepts a domain written without the sc-domain: prefix", () => {
      expect(
        isUrlInProperty("https://example.com/", "example.com", "domain"),
      ).toBe(true);
    });
  });

  describe("domain property with an umlaut", () => {
    const check = (url: string) =>
      isUrlInProperty(url, "sc-domain:bücher.de", "domain");

    it("matches the punycode host the URL parser produces", () => {
      expect(check("https://bücher.de/a")).toBe(true);
      expect(check("https://xn--bcher-kva.de/a")).toBe(true);
      expect(check("https://shop.bücher.de/")).toBe(true);
      expect(check("https://bucher.de/")).toBe(false);
    });

    it("matches a property stored in punycode against an umlaut URL", () => {
      expect(
        isUrlInProperty(
          "https://bücher.de/",
          "sc-domain:xn--bcher-kva.de",
          "domain",
        ),
      ).toBe(true);
    });

    it("refuses an empty or unparsable domain", () => {
      expect(isUrlInProperty("https://a.de/", "sc-domain:", "domain")).toBe(
        false,
      );
      expect(isUrlInProperty("https://a.de/", "sc-domain:a b", "domain")).toBe(
        false,
      );
    });
  });

  describe("url-prefix property", () => {
    const prefix = "https://example.com/shop/";
    const check = (url: string) => isUrlInProperty(url, prefix, "url-prefix");

    it("accepts URLs under the prefix", () => {
      expect(check("https://example.com/shop/")).toBe(true);
      expect(check("https://example.com/shop/a/b?x=1")).toBe(true);
      expect(check("https://EXAMPLE.com/shop/a")).toBe(true);
    });

    it("refuses another path, host or scheme", () => {
      expect(check("https://example.com/blog/x")).toBe(false);
      expect(check("https://example.com/shop")).toBe(false);
      expect(check("https://www.example.com/shop/a")).toBe(false);
      expect(check("http://example.com/shop/a")).toBe(false);
      expect(check("https://example.com:8443/shop/a")).toBe(false);
      expect(check("https://example.com/Shop/a")).toBe(false);
    });

    it("matches an umlaut host in either spelling", () => {
      const umlaut = "https://bücher.de/shop/";
      expect(
        isUrlInProperty(
          "https://xn--bcher-kva.de/shop/a",
          umlaut,
          "url-prefix",
        ),
      ).toBe(true);
      expect(
        isUrlInProperty("https://bücher.de/shop/a", umlaut, "url-prefix"),
      ).toBe(true);
    });
  });
});

describe("propertyTypeOf", () => {
  it("reads the type off the stored property url", () => {
    expect(propertyTypeOf("sc-domain:example.com")).toBe("domain");
    expect(propertyTypeOf("https://example.com/")).toBe("url-prefix");
  });
});
