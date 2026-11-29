import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "SerpFeatureBadge.vue");
const labelsPath = resolve(
  import.meta.dirname,
  "../../utils/serp-feature-labels.ts",
);

describe("SerpFeatureBadge", () => {
  it("covers every SerpFeatureFlag with a short label", () => {
    const source = readFileSync(labelsPath, "utf8");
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
      "compare_sites",
    ]) {
      expect(source).toContain(`${flag}:`);
    }
  });

  it("uses the shared feature-label map instead of its own copy", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain(
      'import { SERP_FEATURE_LABELS } from "~/utils/serp-feature-labels";',
    );
  });

  it("labels the compare_sites block 'Websites'", () => {
    const source = readFileSync(labelsPath, "utf8");
    expect(source).toContain('compare_sites: "Websites",');
  });

  it("tells owned, present and absent apart", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain(
      "'border-primary bg-primary text-primary-foreground': state === 'owned'",
    );
    expect(source).toContain(
      "'border-primary/30 bg-primary/10 text-primary': state === 'present'",
    );
    expect(source).toMatch(/v-if="state === 'owned'"\s+name="lucide:check"/);
  });

  it("styles absent features as struck-through/muted", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("line-through");
  });
});
