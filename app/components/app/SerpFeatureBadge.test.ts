import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "SerpFeatureBadge.vue");

describe("SerpFeatureBadge", () => {
  it("covers every SerpFeatureFlag with a short label", () => {
    const source = readFileSync(componentPath, "utf8");
    for (const flag of [
      "featured_snippet",
      "people_also_ask",
      "local_pack",
      "map",
      "knowledge_graph",
      "images",
      "video",
      "shopping",
      "top_stories",
      "related_searches",
      "ai_overview",
      "sitelinks",
    ]) {
      expect(source).toContain(`${flag}:`);
    }
  });

  it("styles absent features as struck-through/muted", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("line-through");
  });
});
