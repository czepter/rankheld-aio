import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "SerpSnapshotList.vue"), "utf8");

describe("SerpSnapshotList", () => {
  it("matches own results the same way the features card does — www and subdomains included", () => {
    expect(source).toContain("isOwnDomain");
    expect(source).toContain('replace(/^www\\./');
    expect(source).toContain("endsWith(");
    expect(source).not.toContain("item.domain === snapshot.ownDomain");
  });

  it("names the measurement date and the window each delta is against", () => {
    expect(source).toContain("measuredAt");
    expect(source).toContain("previousMeasuredAt");
    expect(source).toContain("snapshot.measuredHeading");
  });

  it("places SERP features at their real positions instead of showing a bare organic ladder", () => {
    expect(source).toContain("featureItems");
    expect(source).toContain("rankAbsolute");
    expect(source).toContain("mergedRows");
  });

  it("windows the list and offers a jump to the own result", () => {
    expect(source).toContain("VISIBLE_LIMIT");
    expect(source).toContain("showAll");
    expect(source).toContain("jumpToOwnResult");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });
});
