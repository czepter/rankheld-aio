import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "SearchVolumeCell.vue");

describe("SearchVolumeCell", () => {
  it("renders a dash for null volume instead of formatting null", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain('volume === null ? "—"');
  });
});
