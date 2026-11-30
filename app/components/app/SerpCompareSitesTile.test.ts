import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "SerpCompareSitesTile.vue"),
  "utf8",
);
const template = source.slice(source.indexOf("<template>"));

describe("SerpCompareSitesTile", () => {
  it("takes its wording and link from the tested helper", () => {
    expect(source).toContain("compareSitesTile(props.summary)");
    expect(template).toContain("t(tile.period.key, tile.period.params)");
    expect(template).toContain("t(tile.placement.key, tile.placement.params)");
  });

  it("is titled like the block and always explains it", () => {
    expect(template).toContain('t("serp.features.compareSites")');
    expect(template).toMatch(
      /<p class="[^"]*">\s*\{\{ t\("serp\.compareSites\.explainer"\) \}\}/,
    );
  });

  it("links to the stored URL, safely, and shows the query-less label", () => {
    const anchor = template.match(/<a\b[\s\S]*?<\/a\s*>/)?.[0];
    expect(anchor).toContain('v-if="tile.link"');
    expect(anchor).toContain(':href="tile.link.href"');
    expect(anchor).toContain('target="_blank"');
    expect(anchor).toContain('rel="noopener noreferrer"');
    expect(anchor).toContain("{{ tile.link.label }}");
    expect(anchor).toContain("min-w-0");
    expect(anchor).toContain("break-all");
  });

  it("is its own card, not a metric card, and has no hardcoded copy", () => {
    expect(template).toContain("prototype-card");
    expect(template).not.toContain("AppMetricCard");
    // Every text node is an interpolation.
    const text = template
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/\{\{[\s\S]*?\}\}/g, "")
      .replace(/<\/?[a-zA-Z](?:"[^"]*"|[^">])*>/g, "")
      .trim();
    expect(text).toBe("");
  });
});
