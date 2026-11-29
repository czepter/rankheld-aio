import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../..");

function read(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("project daily performance drilldown UI", () => {
  it("renders the accepted daily details columns without an extra driver-open action", () => {
    const panel = read("app/components/app/DailyPerformanceDrilldown.vue");

    expect(panel).toContain("Klicks Δ 7T");
    expect(panel).toContain("Impr. Δ 7T");
    expect(panel).toContain("Als Notiz merken");
    expect(panel).not.toContain("Treiber öffnen");
    expect(panel).not.toContain("Anteil am Tag");
  });
});
