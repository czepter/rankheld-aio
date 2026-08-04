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

  it("interleaves SERP features via the behaviorally-tested merge util instead of a bare organic ladder", () => {
    // The sort/merge logic itself is pure and lives in
    // ~/utils/serp-snapshot-merge with real behavioral coverage in
    // app/utils/__tests__/serp-snapshot-merge.test.ts — source-text
    // assertions here just pin that this component is wired to it, not the
    // sort algorithm (which can't be exercised without mounting).
    expect(source).toContain("mergeSnapshotRows");
    expect(source).toContain("mergedRows");
  });

  it("windows the list and offers a jump to the own result", () => {
    expect(source).toContain("VISIBLE_LIMIT");
    expect(source).toContain("showAll");
    expect(source).toContain("jumpToOwnResult");
  });

  it("derives hidden-ness from the own row's real merged index, not the organic-only ownRank", () => {
    // ownRank is organic-only, so it desyncs from the row's actual position
    // once a feature block sorts ahead of it — see ownRowIndex's behavioral
    // test for a worked example. Pin that the fix (index-based) is wired in
    // and the bug (ownRank compared directly against the window) is gone.
    expect(source).toContain("ownRowIndex");
    expect(source).not.toContain("snapshot.ownRank > VISIBLE_LIMIT");
    expect(source).not.toContain("props.snapshot.ownRank > VISIBLE_LIMIT");
  });

  it("guards the empty state against non-empty featureItems with zero organic results", () => {
    expect(source).not.toContain('v-if="snapshot.items.length === 0"');
    expect(source).toContain('v-if="mergedRows.length === 0"');
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });
});
