import { describe, expect, it } from "vitest";
import { resolveTrackedKeywordGroup } from "../tracked-keyword-group-resolve";

const brandGroup = {
  id: 1,
  cuid: "grp_brand",
  name: "Brand",
  createdAt: new Date("2026-01-01"),
  rules: [{ mode: "contains", term: "acme", normalizedTerm: "acme" }],
};

const genericGroup = {
  id: 2,
  cuid: "grp_generic",
  name: "Generic",
  createdAt: new Date("2026-01-02"),
  rules: [{ mode: "contains", term: "seo", normalizedTerm: "seo" }],
};

describe("resolveTrackedKeywordGroup", () => {
  it("prefers a manual group assignment over rule matching", () => {
    const result = resolveTrackedKeywordGroup("acme seo tool", genericGroup.id, [
      brandGroup,
      genericGroup,
    ]);
    expect(result?.id).toBe(genericGroup.id);
  });

  it("falls back to rule matching when no manual group is set", () => {
    const result = resolveTrackedKeywordGroup("acme rank tracker", null, [
      brandGroup,
      genericGroup,
    ]);
    expect(result?.id).toBe(brandGroup.id);
  });

  it("returns null when nothing matches and no manual group is set", () => {
    const result = resolveTrackedKeywordGroup("unrelated phrase", null, [
      brandGroup,
      genericGroup,
    ]);
    expect(result).toBeNull();
  });

  it("returns the first matching group in creation order when multiple rules match", () => {
    const overlapping = {
      id: 3,
      cuid: "grp_overlap",
      name: "Overlap",
      createdAt: new Date("2025-12-01"),
      rules: [{ mode: "contains", term: "seo", normalizedTerm: "seo" }],
    };
    const result = resolveTrackedKeywordGroup("seo tool", null, [
      overlapping,
      genericGroup,
    ]);
    expect(result?.id).toBe(overlapping.id);
  });
});
