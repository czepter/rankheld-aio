import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const projectPerformancePagePath = resolve(
  import.meta.dirname,
  "project/[project]/index.vue",
);

describe("project performance page controls", () => {
  it("does not render hidden search type, device, GSC, sync, or export controls", () => {
    const source = readFileSync(projectPerformancePagePath, "utf8");

    expect(source).not.toContain('label="Suchtyp"');
    expect(source).not.toContain('label="Gerät"');
    expect(source).not.toContain('label: "Geräte"');
    expect(source).not.toContain("GSC verbinden");
    expect(source).not.toContain("Syncs verwalten");
    expect(source).not.toContain("Daten exportieren");
  });
});
