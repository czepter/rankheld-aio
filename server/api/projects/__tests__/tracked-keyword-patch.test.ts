import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { extractCallArgs } from "#server/test/source-scope";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

const source = read("../[cuid]/tracked-keywords/[id].patch.ts");
const utilSource = read("../../../services/serp/writes.ts");
const projectRepoSource = read("../../../repositories/project.repo.ts");

describe("tracked-keyword PATCH endpoint", () => {
  it("requires an authenticated session", () => {
    expect(source).toContain("auth.api.getSession");
    expect(source).toContain("statusCode: 401");
  });

  it("scopes the tracked keyword to the authenticated user's project", () => {
    // Sub-project 4 moved ownership scoping out of the adapter and into
    // requireProjectAccess -> project.repo.findByCuidAndUser, which is what
    // now issues the userId-scoped SQL. Pin the predicate there instead.
    expect(source).toMatch(
      /requireProjectAccess\(\s*session\.user\.id,\s*cuid as string,\s*"project\.write",?\s*\)/,
    );
    expect(projectRepoSource).toContain("eq(projects.userId, userId)");
    // The adapter itself must not regain a raw db import now that the query
    // lives in the repository layer — a regression back to inline SQL here
    // would silently duplicate/bypass the ownership check above.
    expect(source).not.toContain("#server/db");
  });

  it("forwards the update result's failure reason as the 404 statusMessage", () => {
    expect(source).toContain("statusMessage: result.reason");
  });

  it("calls updateTrackedKeyword with the parsed body", () => {
    expect(source).toContain("updateTrackedKeyword(");
  });

  it("updateTrackedKeyword emits distinct reason strings for each failure case", () => {
    expect(utilSource).toContain('"not_found"');
    expect(utilSource).toContain('"target_page_not_found"');
    expect(utilSource).toContain('"group_not_found"');
  });

  it("forwards fetchFrequency from the request body to updateTrackedKeyword", () => {
    // `toContain("fetchFrequency")` used to be the whole test, and it could
    // not fail: the string is also in the `readBody<{ ... fetchFrequency?:
    // string }>` type annotation a few lines above the call, so deleting the
    // forwarding line left this green. Scope to the call's own argument list.
    const args = extractCallArgs(source, "updateTrackedKeyword(");
    expect(args).toContain("fetchFrequency: body?.fetchFrequency");
  });
});
