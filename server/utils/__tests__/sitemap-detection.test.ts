import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  COMMON_SITEMAP_PATHS,
  detectInitialSitemapUrl,
  detectSitemapUrls,
  inspectSitemapUrl,
  parseRobotsSitemapUrls,
} from "#server/utils/sitemap-detection";

// Every test above provides its own `fetcher`, so this mock is never
// consulted by them. It exists only for the "default fetcher" describe block
// below, which proves the module's built-in fetcher (used whenever a caller
// doesn't inject one — i.e. every real, non-test call) is routed through the
// SSRF validator rather than a raw `fetch`.
const fetchWithRedirectValidationMock = vi.hoisted(() => vi.fn());
vi.mock("#server/workers/lib/url-validator", () => ({
  fetchWithRedirectValidation: fetchWithRedirectValidationMock,
}));

describe("parseRobotsSitemapUrls", () => {
  it("extracts sitemap URLs from robots.txt case-insensitively", () => {
    expect(
      parseRobotsSitemapUrls(`
        User-agent: *
        Disallow: /admin
        sitemap: https://example.com/sitemap_index.xml
        Sitemap: https://example.com/news-sitemap.xml
      `),
    ).toEqual([
      "https://example.com/sitemap_index.xml",
      "https://example.com/news-sitemap.xml",
    ]);
  });

  it("resolves relative sitemap entries against the project root URL", () => {
    expect(
      parseRobotsSitemapUrls(
        `
          Sitemap: /sitemap_index.xml
          Sitemap: sitemap-news.xml
        `,
        "https://www.example.com",
      ),
    ).toEqual([
      "https://www.example.com/sitemap_index.xml",
      "https://www.example.com/sitemap-news.xml",
    ]);
  });
});

describe("detectInitialSitemapUrl", () => {
  it("uses the first reachable sitemap declared in robots.txt", async () => {
    const fetcher = vi.fn(async (url: string) => ({
      ok:
        url === "https://www.example.com/robots.txt" ||
        url === "https://www.example.com/sitemap_index.xml",
      text: async () =>
        url.endsWith("/robots.txt")
          ? "Sitemap: https://www.example.com/sitemap_index.xml"
          : "<sitemapindex />",
    }));

    await expect(
      detectInitialSitemapUrl("https://www.example.com", { fetcher }),
    ).resolves.toBe("https://www.example.com/sitemap_index.xml");
  });

  it("probes common sitemap alternatives when robots.txt does not declare one", async () => {
    const fetcher = vi.fn(async (url: string) => ({
      ok: url === "https://www.example.com/sitemap_index.xml",
      text: async () => "",
    }));

    await expect(
      detectInitialSitemapUrl("https://www.example.com", { fetcher }),
    ).resolves.toBe("https://www.example.com/sitemap_index.xml");

    const requestedUrls = fetcher.mock.calls.map(([url]) => url);
    expect(requestedUrls).toContain("https://www.example.com/robots.txt");
    expect(requestedUrls[1]).toBe("https://www.example.com/sitemap_index.xml");
    expect(requestedUrls).not.toContain("https://www.example.com/sitemap.xml");
  });

  it("falls back to /sitemap.xml when no candidate is reachable", async () => {
    const fetcher = vi.fn(async () => ({
      ok: false,
      text: async () => "",
    }));

    await expect(
      detectInitialSitemapUrl("https://www.example.com/", { fetcher }),
    ).resolves.toBe("https://www.example.com/sitemap.xml");
  });

  it("keeps common sitemap candidates explicit and ordered", () => {
    expect(COMMON_SITEMAP_PATHS).toEqual([
      "/sitemap_index.xml",
      "/sitemap-index.xml",
      "/sitemap.xml",
      "/wp-sitemap.xml",
      "/sitemap1.xml",
      "/sitemap.xml.gz",
    ]);
  });
});

describe("detectSitemapUrls", () => {
  it("combines robots.txt and common path sources for the same sitemap", async () => {
    const fetcher = vi.fn(async (url: string) => ({
      ok:
        url === "https://www.example.com/robots.txt" ||
        url === "https://www.example.com/sitemap.xml",
      text: async () =>
        url.endsWith("/robots.txt")
          ? "Sitemap: https://www.example.com/sitemap.xml"
          : "<sitemapindex />",
    }));

    await expect(
      detectSitemapUrls("https://www.example.com", { fetcher }),
    ).resolves.toEqual([
      {
        url: "https://www.example.com/sitemap.xml",
        sources: ["robots.txt", "sitemap.xml"],
      },
    ]);
  });
});

describe("inspectSitemapUrl", () => {
  it("recognizes sitemap indexes and counts URLs from child sitemaps", async () => {
    const fetcher = vi.fn(async (url: string) => {
      const responses: Record<string, string> = {
        "https://50mm-freunde.de/sitemap.xml": `
          <sitemapindex>
            <sitemap>
              <loc>https://50mm-freunde.de/sitemap_pages.xml</loc>
            </sitemap>
            <sitemap>
              <loc>https://50mm-freunde.de/sitemap_stories.xml</loc>
            </sitemap>
          </sitemapindex>
        `,
        "https://50mm-freunde.de/sitemap_pages.xml": `
          <urlset>
            <url><loc>https://50mm-freunde.de/freie-trauung/</loc></url>
            <url><loc>https://50mm-freunde.de/kontakt/</loc></url>
          </urlset>
        `,
        "https://50mm-freunde.de/sitemap_stories.xml": `
          <urlset>
            <url><loc>https://50mm-freunde.de/story/babybauch/</loc></url>
          </urlset>
        `,
      };

      return {
        ok: url in responses,
        text: async () => responses[url] ?? "",
      };
    });

    await expect(
      inspectSitemapUrl("https://50mm-freunde.de/sitemap.xml", { fetcher }),
    ).resolves.toEqual({
      isIndex: true,
      urlCount: 3,
      discoveredSitemaps: [
        {
          url: "https://50mm-freunde.de/sitemap_pages.xml",
          isIndex: false,
          urlCount: 2,
          discoveredFrom: "https://50mm-freunde.de/sitemap.xml",
        },
        {
          url: "https://50mm-freunde.de/sitemap_stories.xml",
          isIndex: false,
          urlCount: 1,
          discoveredFrom: "https://50mm-freunde.de/sitemap.xml",
        },
      ],
    });

    expect(fetcher).toHaveBeenCalledWith(
      "https://50mm-freunde.de/sitemap_pages.xml",
      expect.any(Object),
    );
    expect(fetcher).toHaveBeenCalledWith(
      "https://50mm-freunde.de/sitemap_stories.xml",
      expect.any(Object),
    );
  });

  it("does not fetch child sitemaps from other hosts", async () => {
    const fetcher = vi.fn(async (url: string) => ({
      ok: true,
      text: async () =>
        url === "https://50mm-freunde.de/sitemap.xml"
          ? `
            <sitemapindex>
              <sitemap>
                <loc>https://internal.example.test/sitemap.xml</loc>
              </sitemap>
            </sitemapindex>
          `
          : "<urlset><url><loc>https://50mm-freunde.de/hidden/</loc></url></urlset>",
    }));

    await expect(
      inspectSitemapUrl("https://50mm-freunde.de/sitemap.xml", { fetcher }),
    ).resolves.toEqual({
      isIndex: true,
      urlCount: 0,
      discoveredSitemaps: [],
    });

    expect(fetcher).not.toHaveBeenCalledWith(
      "https://internal.example.test/sitemap.xml",
      expect.any(Object),
    );
  });
});

describe("default fetcher — SSRF protection (no custom fetcher supplied)", () => {
  beforeEach(() => {
    fetchWithRedirectValidationMock.mockReset();
  });

  it("detectSitemapUrls: routes every probe through the SSRF validator for a metadata-IP rootUrl, never a raw fetch", async () => {
    fetchWithRedirectValidationMock.mockRejectedValue(
      new Error("SSRF: private/reserved IP rejected"),
    );

    const result = await detectSitemapUrls("http://169.254.169.254/");

    expect(fetchWithRedirectValidationMock).toHaveBeenCalled();
    for (const call of fetchWithRedirectValidationMock.mock.calls) {
      expect(call[0]).toMatch(/^http:\/\/169\.254\.169\.254/);
    }
    // Every candidate was rejected by the validator, so detection falls back
    // to the (also unreachable) default sitemap.xml URL rather than ever
    // having issued a raw request to the metadata endpoint.
    expect(result).toEqual([
      { url: "http://169.254.169.254/sitemap.xml", sources: ["sitemap.xml"] },
    ]);
  });

  it("detectInitialSitemapUrl: falls back to the default URL without bypassing validation for a loopback rootUrl (e.g. the app's own Redis host)", async () => {
    fetchWithRedirectValidationMock.mockRejectedValue(
      new Error("SSRF: private/reserved IP rejected"),
    );

    await expect(detectInitialSitemapUrl("http://127.0.0.1/")).resolves.toBe(
      "http://127.0.0.1/sitemap.xml",
    );
    expect(fetchWithRedirectValidationMock).toHaveBeenCalled();
  });

  it("inspectSitemapUrl: an SSRF-rejected sitemap URL yields an empty inspection instead of throwing", async () => {
    fetchWithRedirectValidationMock.mockRejectedValue(
      new Error("SSRF: private/reserved IP rejected"),
    );

    await expect(
      inspectSitemapUrl("http://169.254.169.254/sitemap.xml"),
    ).resolves.toEqual({ isIndex: false, urlCount: 0, discoveredSitemaps: [] });
  });
});
