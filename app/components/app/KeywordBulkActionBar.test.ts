import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "KeywordBulkActionBar.vue");
const source = readFileSync(componentPath, "utf8");

describe("KeywordBulkActionBar", () => {
  it("reports how many rows are selected", () => {
    expect(source).toContain("bulkBar.selectedCount");
  });

  it("offers group, target page, frequency and pause actions", () => {
    expect(source).toContain("assign-group");
    expect(source).toContain("assign-target-page");
    expect(source).toContain("set-frequency");
    expect(source).toContain("set-active");
  });

  it("offers the measure mode with the usual monthly amount", () => {
    expect(source).toContain("set-measure-mode");
    expect(source).toContain("measureMode.bulk.option");
    expect(source).toContain("byMeasureMode[mode].typicalUsd");
  });

  it("offers a way out of the selection", () => {
    expect(source).toContain("clear");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    expect(source).not.toContain('Gruppe zuweisen"');
  });
});
