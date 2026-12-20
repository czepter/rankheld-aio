import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { extractCallArgs, extractFnBody } from "#server/test/source-scope";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

describe("tracked-keyword-groups endpoints", () => {
  it("GET / lists groups scoped to the owned project", () => {
    const src = read("../[cuid]/tracked-keyword-groups/index.get.ts");
    // Sub-project 4 renamed the ownership-scoping helper from
    // requireProjectAccessForEvent to requireProjectAccess; the guarantee pinned here
    // (this endpoint is scoped to a project the caller owns) is unchanged —
    // matches what the sibling already-passing adapters assert.
    expect(src).toContain("requireProjectAccess");
    expect(src).toContain("listTrackedKeywordGroupDtos");
    // The SQL moved into the service/repo layers; guard against a regression
    // back to raw DB access in the adapter itself.
    expect(src).not.toContain("#server/db");
  });

  it("POST / validates the body with keywordGroupBodySchema", () => {
    const src = read("../[cuid]/tracked-keyword-groups/index.post.ts");
    expect(src).toContain("keywordGroupBodySchema");
    expect(src).not.toContain("#server/db");
  });

  it("createTrackedKeywordGroup normalizes rules via normalizeKeywordGroupRules", () => {
    // A file-wide `toContain("normalizeKeywordGroupRules")` used to be the
    // whole test, and it proved only that the import on line 5 existed — the
    // call could have been deleted from every function in the file and this
    // stayed green. The path is two hops, so pin both: the write calls
    // `requireNonEmptyRules`, and `requireNonEmptyRules` is what normalizes.
    const src = read("../../../services/serp/group-writes.ts");

    const createBody = extractFnBody(
      src,
      "export async function createTrackedKeywordGroup",
    );
    expect(createBody).toContain("requireNonEmptyRules(input)");

    const normalizeBody = extractFnBody(src, "function requireNonEmptyRules");
    expect(normalizeBody).toContain("normalizeKeywordGroupRules(input.rules)");
  });

  it("GET /[groupId] returns group detail with matched keywords, filtering by the DTO's resolved groupId", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].get.ts");
    expect(src).not.toContain("#server/db");

    // The keyword-listing + group-membership filter moved into
    // getTrackedKeywordGroupDetail (server/services/serp/group-detail.ts,
    // Task 5 of the sub-project 4 plan) — pin the guarantee there.
    const serviceSrc = read("../../../services/serp/group-detail.ts");
    expect(serviceSrc).toContain("listTrackedKeywordDtos");
    expect(serviceSrc).toContain("d.groupId === group.cuid");
  });

  it("PATCH /[groupId] replaces name/rules", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].patch.ts");
    expect(src).toContain("keywordGroupBodySchema");
    expect(src).not.toContain("#server/db");
  });

  it("DELETE /[groupId] removes the group", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].delete.ts");
    expect(src).not.toContain("#server/db");

    // The DELETE statement moved into the repository (Task 5 of the
    // sub-project 4 plan) — pin the guarantee there.
    const repoSrc = read("../../../repositories/tracked-keyword-group.repo.ts");
    expect(repoSrc).toContain("db.delete(trackedKeywordGroups)");
  });

  it("tracked-keywords PATCH endpoint accepts groupId", () => {
    // Same defect as the `fetchFrequency` assertion in
    // tracked-keyword-patch.test.ts: `toContain("groupId")` matched the
    // `readBody<{ ... groupId?: string | null }>` type annotation, not the
    // forwarding call, so the endpoint could stop accepting groupId entirely
    // without this noticing. Scope to the call's own argument list.
    const src = read("../[cuid]/tracked-keywords/[id].patch.ts");
    const args = extractCallArgs(src, "updateTrackedKeyword(");
    expect(args).toContain("groupId: body?.groupId");
  });

  it("POST bulk-frequency scopes to the owned project and recomputes affected units", () => {
    const src = read("../[cuid]/tracked-keywords/bulk-frequency.post.ts");
    // See the rename note above: requireProjectAccess is the current name for
    // the ownership-scoping guarantee.
    expect(src).toContain("requireProjectAccess");
    expect(src).toContain("isSerpFetchFrequency");
    expect(src).not.toContain("#server/db");

    // The bulk update + per-unit frequency recompute moved into
    // bulkUpdateTrackedKeywordFetchFrequency (server/services/serp/writes.ts,
    // Task 6 of the sub-project 4 plan) — pin the guarantee there.
    const serviceSrc = read("../../../services/serp/writes.ts");
    expect(serviceSrc).toContain("recomputeSerpKeywordFrequency");
  });
});
