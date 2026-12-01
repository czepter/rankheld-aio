import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "MetricCard.vue");

describe("MetricCard", () => {
  it("leaves KPI grid borders to the parent container", () => {
    const source = readFileSync(componentPath, "utf8");
    const cardClass = source.match(
      /const cardClass = computed\(\(\) => \[\s*"([^"]+)"/s,
    )?.[1];
    const cardClassTokens = cardClass?.split(/\s+/) ?? [];

    expect(cardClass).toBeDefined();
    expect(cardClassTokens).not.toContain("border");
    expect(cardClassTokens).not.toContain("border-border");
    expect(cardClassTokens).toContain("bg-card");
  });

  it("lets a long caption wrap instead of cutting it off", () => {
    const source = readFileSync(componentPath, "utf8");
    const captionClass = source.match(
      /<p v-if="caption" class="([^"]+)">\s*\{\{ caption \}\}/,
    )?.[1];

    expect(captionClass).toBeDefined();
    expect(captionClass).not.toMatch(
      /truncate|whitespace-nowrap|line-clamp|(^|\s)(w|max-w)-/,
    );
  });
});
