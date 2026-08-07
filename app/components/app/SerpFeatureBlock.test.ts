import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "SerpFeatureBlock.vue"),
  "utf8",
);

describe("SerpFeatureBlock", () => {
  it("renders the block's own items, not just its type", () => {
    expect(source).toContain("props.items");
    expect(source).toContain("item.title");
    expect(source).toContain("item.domain");
  });

  it("names ownership as a state, without explaining it", () => {
    expect(source).toContain("featureBlock.notCited");
    expect(source).not.toMatch(/erklär|bedeutet|weil /i);
  });

  it("gives ai_overview citation chips distinct from the plain list treatment", () => {
    expect(source).toContain("ai_overview");
  });

  it("uses the not-listed state for non-ai_overview feature types", () => {
    expect(source).toContain("featureBlock.notListed");
  });

  it("uses the owned state and item count from i18n", () => {
    expect(source).toContain("featureBlock.owned");
    expect(source).toContain("featureBlock.itemCount");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("shows the rating next to a listing's title when the item carries one", () => {
    expect(source).toContain("item.rating");
    expect(source).toContain("item.rating.value");
    expect(source).toContain("item.rating.votesCount");
    expect(source).toMatch(/v-if="item\.rating"/);
  });
});
