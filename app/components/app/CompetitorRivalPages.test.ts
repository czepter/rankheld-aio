import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorRivalPages.vue"),
  "utf8",
);

describe("CompetitorRivalPages", () => {
  it("renders each page as a link to the live URL", () => {
    expect(source).toContain(':href="page.url"');
    expect(source).toContain('rel="noopener noreferrer"');
  });

  it("never passes an internal route, since no page record exists for a foreign domain", () => {
    expect(source).not.toContain(':to="');
    expect(source).not.toContain("<NuxtLink");
  });

  it("shows an empty state instead of a blank card when there is no overlap", () => {
    expect(source).toContain("pages.length === 0");
    expect(source).toContain("serp.competitors.detail.rivalPages.empty");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
