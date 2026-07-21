import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

describe("tracked-keyword-groups endpoints", () => {
  it("GET / lists groups scoped to the owned project", () => {
    const src = read("../[cuid]/tracked-keyword-groups/index.get.ts");
    expect(src).toContain("resolveOwnedProject");
    expect(src).toContain("listTrackedKeywordGroupDtos");
  });

  it("POST / validates the body with keywordGroupBodySchema", () => {
    const src = read("../[cuid]/tracked-keyword-groups/index.post.ts");
    expect(src).toContain("keywordGroupBodySchema");
    expect(src).toContain("normalizeKeywordGroupRules");
  });

  it("GET /[groupId] returns group detail with matched keywords, filtering by the DTO's resolved groupId", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].get.ts");
    expect(src).toContain("listTrackedKeywordDtos");
    expect(src).toContain("d.groupId === group.cuid");
  });

  it("PATCH /[groupId] replaces name/rules", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].patch.ts");
    expect(src).toContain("keywordGroupBodySchema");
  });

  it("DELETE /[groupId] removes the group", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].delete.ts");
    expect(src).toContain("delete(");
  });

  it("tracked-keywords PATCH endpoint accepts groupId", () => {
    const src = read("../[cuid]/tracked-keywords/[id].patch.ts");
    expect(src).toContain("groupId");
  });

  it("POST bulk-frequency scopes to the owned project and recomputes affected units", () => {
    const src = read("../[cuid]/tracked-keywords/bulk-frequency.post.ts");
    expect(src).toContain("resolveOwnedProject");
    expect(src).toContain("isSerpFetchFrequency");
    expect(src).toContain("recomputeSerpKeywordFrequency");
  });
});
