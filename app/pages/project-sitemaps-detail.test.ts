import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import de from "../../i18n/locales/de";

const projectSitemapsPagePath = resolve(
  import.meta.dirname,
  "project/[project]/onpage/sitemaps/index.vue",
);
const projectSitemapDetailPagePath = resolve(
  import.meta.dirname,
  "project/[project]/onpage/sitemaps/[sitemapCuid].vue",
);

describe("project sitemaps detail view", () => {
  // As the parent of the detail route without a <NuxtPage>, the list was
  // shown on the detail URL too.
  it("keeps the list a sibling of the detail route, not its parent", () => {
    expect(
      existsSync(
        resolve(import.meta.dirname, "project/[project]/onpage/sitemaps.vue"),
      ),
    ).toBe(false);
  });

  it("links sitemap rows to a dedicated detail sub-page by sitemap cuid", () => {
    const source = readFileSync(projectSitemapsPagePath, "utf8");

    // The row opens on a click; the menu names the same action for a keyboard.
    expect(source).toContain("openable");
    expect(de.detail.sitemap.actions.open).toBe("Details anzeigen");
    expect(source).toContain("projectSitemapPath(projectId, sitemap)");
    expect(source).not.toContain("route.query.sitemap");
    expect(source).not.toContain("Sitemap-Details");
  });

  it("renders the sitemap details on a dedicated cuid route param page", () => {
    const source = readFileSync(projectSitemapDetailPagePath, "utf8");

    expect(source).toContain("route.params.sitemapCuid");
    expect(source).toContain("detail.sitemap.factsTitle");
    expect(de.detail.sitemap.factsTitle).toBe("Sitemap-Details");
    expect(source).toContain("detail.sitemap.indexed");
    expect(de.detail.sitemap.indexed).toBe("Indexierte URLs");
    expect(source).toContain("selectedSitemap");
  });
});

describe("project sitemap detail heading", () => {
  const source = readFileSync(projectSitemapDetailPagePath, "utf8");

  it("says not found only when the sitemap is missing", () => {
    expect(source).toMatch(
      /state\.value === "notfound"\s*\? "detail\.sitemap\.notFoundTitle"\s*: "detail\.sitemap\.title"/,
    );
    expect(source.match(/detail\.sitemap\.notFoundTitle/g)).toHaveLength(1);
    expect(de.detail.sitemap.title).toBe("Sitemap");
  });
});
