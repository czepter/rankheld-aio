import { describe, expect, it } from "vitest";

import { ServiceError } from "#server/services/errors";
import { normalizeSitemapUrl } from "#server/utils/sitemap-url";

const ROOT = "https://www.example.co.uk/";

describe("normalizeSitemapUrl", () => {
  it("accepts an address on the project's site and drops the fragment", () => {
    expect(
      normalizeSitemapUrl("  https://example.co.uk/sitemap.xml#top ", ROOT),
    ).toBe("https://example.co.uk/sitemap.xml");
  });

  it("accepts another subdomain of the same registrable domain", () => {
    expect(normalizeSitemapUrl("https://cdn.example.co.uk/s.xml", ROOT)).toBe(
      "https://cdn.example.co.uk/s.xml",
    );
  });

  it.each([
    ["not a url", "Not a valid URL"],
    ["ftp://example.co.uk/s.xml", "Only http and https URLs can be sitemaps"],
    [
      "https://user:pw@example.co.uk/s.xml",
      "A sitemap URL cannot carry credentials",
    ],
  ])("rejects %s", (input, message) => {
    expect(() => normalizeSitemapUrl(input, ROOT)).toThrowError(message);
  });

  it("rejects another domain and says why", () => {
    try {
      normalizeSitemapUrl("https://evil.example.com/s.xml", ROOT);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceError);
      expect(error).toMatchObject({
        statusCode: 400,
        data: { reason: "other-domain" },
      });
    }
  });
});
