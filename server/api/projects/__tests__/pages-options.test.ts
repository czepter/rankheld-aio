import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(new URL("../[cuid]/pages/options.get.ts", import.meta.url)),
  "utf8",
);

describe("project pages options endpoint", () => {
  it("requires an authenticated session", () => {
    expect(source).toContain("auth.api.getSession");
    expect(source).toContain("statusCode: 401");
  });

  it("scopes pages to the authenticated user's project", () => {
    expect(source).toContain("eq(projects.userId, session.user.id)");
    expect(source).toContain("eq(pages.projectId, project.id)");
  });

  it("selects only id (cuid) and url, ordered by url", () => {
    expect(source).toContain("pages.cuid");
    expect(source).toContain("pages.url");
    expect(source).toContain("orderBy");
  });
});
