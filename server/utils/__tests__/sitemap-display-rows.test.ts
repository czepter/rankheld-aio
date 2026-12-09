import { describe, expect, it } from "vitest";
import { buildDetectedSitemapRows } from "#server/utils/sitemap-display-rows";

describe("buildDetectedSitemapRows", () => {
  it("adds child sitemaps discovered from an index and keeps combined sources", () => {
    const capturedAt = new Date("2026-06-05T12:00:00.000Z");

    expect(
      buildDetectedSitemapRows(
        [
          {
            url: "https://50mm-freunde.de/sitemap.xml",
            sources: ["robots.txt", "sitemap.xml"],
            inspection: {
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
            },
          },
        ],
        capturedAt,
        (url) => `sitemap-id:${url}`,
      ),
    ).toEqual([
      {
        cuid: "sitemap-id:https://50mm-freunde.de/sitemap.xml",
        url: "https://50mm-freunde.de/sitemap.xml",
        isIndex: true,
        submitted: "2026-06-05",
        lastRead: "2026-06-05",
        discovered: 3,
        indexed: 0,
        status: "ok",
        sources: [{ kind: "robots" }, { kind: "path", ref: "/sitemap.xml" }],
        state: "active",
      },
      {
        cuid: "sitemap-id:https://50mm-freunde.de/sitemap_pages.xml",
        url: "https://50mm-freunde.de/sitemap_pages.xml",
        isIndex: false,
        submitted: "2026-06-05",
        lastRead: "2026-06-05",
        discovered: 2,
        indexed: 0,
        status: "ok",
        sources: [{ kind: "index", ref: "sitemap.xml" }],
        state: "active",
      },
      {
        cuid: "sitemap-id:https://50mm-freunde.de/sitemap_stories.xml",
        url: "https://50mm-freunde.de/sitemap_stories.xml",
        isIndex: false,
        submitted: "2026-06-05",
        lastRead: "2026-06-05",
        discovered: 1,
        indexed: 0,
        status: "ok",
        sources: [{ kind: "index", ref: "sitemap.xml" }],
        state: "active",
      },
    ]);
  });
});
