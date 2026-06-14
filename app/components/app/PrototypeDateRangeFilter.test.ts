import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(
  import.meta.dirname,
  "PrototypeDateRangeFilter.vue",
);

describe("PrototypeDateRangeFilter", () => {
  it("does not render its trigger with an always-active primary border", () => {
    const source = readFileSync(componentPath, "utf8");
    const triggerClass = source.match(
      /<button\s+type="button"\s+class="([^"]+)"/s,
    )?.[1];
    const triggerClassTokens = triggerClass?.split(/\s+/) ?? [];

    expect(triggerClass).toBeDefined();
    expect(triggerClassTokens).toContain("border-border");
    expect(triggerClassTokens).not.toContain("border-primary");
  });
});
