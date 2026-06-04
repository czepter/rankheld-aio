import { describe, expect, it, vi } from "vitest";
import {
  COMMON_SITEMAP_PATHS,
  detectInitialSitemapUrl,
  parseRobotsSitemapUrls,
} from "#server/utils/sitemap-detection";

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
