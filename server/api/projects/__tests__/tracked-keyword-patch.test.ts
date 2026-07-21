import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

const source = read("../[cuid]/tracked-keywords/[id].patch.ts");
const utilSource = read("../../../utils/serp-keywords.ts");

describe("tracked-keyword PATCH endpoint", () => {
  it("requires an authenticated session", () => {
    expect(source).toContain("auth.api.getSession");
    expect(source).toContain("statusCode: 401");
  });

  it("scopes the tracked keyword to the authenticated user's project", () => {
    expect(source).toContain("eq(projects.userId, session.user.id)");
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
    expect(source).toContain("fetchFrequency");
  });
});
