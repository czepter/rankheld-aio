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

// RANKH-137 point 9 and RANKH-123: a new result says so once, legibly.
describe("SerpResultRow: new results and addresses", () => {
  it("says 'new' only in the change column, not as a chip as well", () => {
    expect(source).not.toContain("snapshot.newBadge");
    expect(source.match(/v-if="isNew"/g)).toHaveLength(1);
    expect(source).toContain('t("detail.keyword.serp.new")');
  });

  it("draws the address, breadcrumb and 'new' in fg-2, never fg-3", () => {
    expect(source).not.toContain("text-fg-3");
    expect(source).toMatch(
      /font-mono text-xs text-fg-2[^>]*>\s*\{\{ displayUrl/,
    );
  });
});
