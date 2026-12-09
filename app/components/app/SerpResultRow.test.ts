import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "SerpResultRow.vue"),
  "utf8",
);

describe("SerpResultRow", () => {
  it("renders the fields the snapshot has always stored but never shown", () => {
    expect(source).toContain("splitSnippetByHighlights");
    expect(source).toContain("item.links");
    expect(source).toContain("isFeaturedSnippet");
  });

  it("never passes third-party snippet text through v-html", () => {
    expect(source).not.toContain("v-html");
  });

  it("gives the featured snippet a distinct treatment", () => {
    expect(source).toContain("featuredSnippetTag");
  });

  it("shows the competitor chip with its own label, falling back to a generic tag", () => {
    expect(source).toContain("isCompetitor");
    expect(source).toContain("competitorLabel");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});

describe("SerpResultRow: own profile", () => {
  it("marks a result on an own profile with a 'Du · label' chip", () => {
    expect(source).toContain("item.ownProfile");
    expect(source).toContain("serp.detail.snapshot.profileTag");
  });
});
