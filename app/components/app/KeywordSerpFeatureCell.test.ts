import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(
  import.meta.dirname,
  "KeywordSerpFeatureCell.vue",
);
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordSerpFeatureCell", () => {
  it("drops related_searches, which is present on every keyword", () => {
    expect(source()).toContain('"related_searches"');
    expect(source()).toContain("HIDDEN_FEATURES");
  });

  it("does not hide compare_sites", () => {
    const hidden = source().match(
      /const HIDDEN_FEATURES: SerpFeatureFlag\[\] = \[([^\]]*)\]/,
    )?.[1];
    expect(hidden).toBeDefined();
    expect(hidden).not.toContain("compare_sites");
  });

  it("caps the visible features and summarises the rest", () => {
    expect(source()).toContain("VISIBLE_LIMIT");
    expect(source()).toContain("serpFeatures.more");
  });

  it("claims presence, never ownership", () => {
    // The listing DTO carries `features` only — featureOwnership lives on the
    // snapshot. A checkmark here would assert something unknown.
    expect(source()).not.toContain("ownership");
    expect(source()).not.toContain("owned");
  });

  it("keeps the full list reachable as a title attribute", () => {
    expect(source()).toContain("serpFeatures.allTitle");
  });

  it("renders muted, stacked entries rather than accent badges", () => {
    expect(source()).toContain("text-muted-foreground");
    expect(source()).not.toContain("AppSerpFeatureBadge");
  });
});
