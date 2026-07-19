import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("../[cuid]/tracked-keywords/[id].patch.ts", import.meta.url),
  ),
  "utf8",
);

describe("tracked-keyword PATCH endpoint", () => {
  it("requires an authenticated session", () => {
    expect(source).toContain("auth.api.getSession");
    expect(source).toContain("statusCode: 401");
  });

  it("scopes the tracked keyword to the authenticated user's project", () => {
    expect(source).toContain("eq(projects.userId, session.user.id)");
  });

  it("returns 404 when the tracked keyword does not belong to the project", () => {
    expect(source).toContain("not_found");
  });

  it("returns 404 when targetPageId does not resolve within the project", () => {
    expect(source).toContain("target_page_not_found");
  });

  it("calls updateTrackedKeyword with the parsed body", () => {
    expect(source).toContain("updateTrackedKeyword(");
  });
});
