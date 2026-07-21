import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const projectSitemapsPagePath = resolve(
  import.meta.dirname,
  "project/[project]/search-console/sitemaps.vue",
);
const projectSitemapDetailPagePath = resolve(
  import.meta.dirname,
  "project/[project]/search-console/sitemaps/[sitemapCuid].vue",
);

describe("project sitemaps detail view", () => {
  it("links sitemap rows to a dedicated detail sub-page by sitemap cuid", () => {
    const source = readFileSync(projectSitemapsPagePath, "utf8");

    expect(source).toContain("Details anzeigen");
    expect(source).toContain("projectSitemapPath(projectId, sitemap)");
    expect(source).not.toContain("route.query.sitemap");
    expect(source).not.toContain("Sitemap-Details");
  });

  it("renders the sitemap details on a dedicated cuid route param page", () => {
    const source = readFileSync(projectSitemapDetailPagePath, "utf8");

    expect(source).toContain("route.params.sitemapCuid");
    expect(source).toContain("Sitemap-Details");
    expect(source).toContain("Indexierte URLs");
    expect(source).toContain("selectedSitemap");
  });
});
