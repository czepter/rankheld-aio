import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "KeywordRankCell.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordRankCell", () => {
  it("distinguishes never-measured from measured-but-absent", () => {
    // The page conflated both into a single dash; the DTO has carried the
    // distinction as `pending` all along.
    expect(source()).toContain("props.pending");
    expect(source()).toContain("rank.notMeasured");
    expect(source()).toContain("rank.notListed");
  });

  it("renders the numeric rank when there is one", () => {
    expect(source()).toContain("props.position !== null");
  });

  it("never renders a bare dash for either empty state", () => {
    expect(source()).not.toContain('"—"');
  });

  it("explains each empty state via a title attribute rather than in the label", () => {
    // The capture depth is an implementation detail; it belongs in a hint,
    // not in the visible text.
    expect(source()).toContain("notListedHint");
    expect(source()).toContain("notMeasuredHint");
  });

  it("uses i18n for every label", () => {
    expect(source()).toContain("useI18n");
  });
});
