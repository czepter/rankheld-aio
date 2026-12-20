import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { extractFnBody } from "#server/test/source-scope";

// Sub-project 5 moved this endpoint's ownership/page queries onto the
// service+repository layers (server/services/pages/options.ts,
// server/repositories/page.repo.ts). The adapter itself no longer contains
// any Drizzle query source, so the assertions below were repointed at the
// layer that now owns each guarantee instead of grepping the adapter for
// query fragments that no longer live there. Behavior is covered
// byte-for-byte by
// server/api/projects/[cuid]/pages/__tests__/options.characterization.itest.ts.

const adapterSource = readFileSync(
  fileURLToPath(new URL("../[cuid]/pages/options.get.ts", import.meta.url)),
  "utf8",
);

const repoSource = readFileSync(
  fileURLToPath(new URL("../../../repositories/page.repo.ts", import.meta.url)),
  "utf8",
);

const serviceSource = readFileSync(
  fileURLToPath(new URL("../../../services/pages/options.ts", import.meta.url)),
  "utf8",
);

describe("project pages options endpoint", () => {
  it("requires an authenticated session", () => {
    expect(adapterSource).toContain("auth.api.getSession");
    expect(adapterSource).toContain("statusCode: 401");
  });

  it("is a pure adapter: no direct database/table/repository imports", () => {
    expect(adapterSource).not.toContain("#server/db");
    expect(adapterSource).not.toContain("schema.postgres");
    expect(adapterSource).not.toContain("#server/repositories");
  });

  it("delegates to the service, which scopes pages via requireProjectAccess", () => {
    expect(adapterSource).toContain("listPageOptions");
    expect(serviceSource).toContain("requireProjectAccess");
  });

  it("selects id (cuid), url, and statusCode, ordered by url (page.repo.ts)", () => {
    // All four assertions here were file-wide and none could fail:
    // page.repo.ts has fourteen exported functions, `orderBy` appears at six
    // unrelated call sites, `pages.cuid` also appears in a doc comment, and
    // `listOptionsByProjectId` matched its own `export async function` line.
    // Scope every one of them to the function that owns the guarantee — and
    // pin the projection exactly, because "selects id/url/statusCode" is the
    // claim, and a `toContain` pair cannot say "only".
    const body = extractFnBody(
      repoSource,
      "export async function listOptionsByProjectId",
    );
    expect(body).toContain(
      ".select({ id: pages.cuid, url: pages.url, statusCode: pages.statusCode })",
    );
    expect(body).toContain(".orderBy(asc(pages.url))");
    expect(body).toContain("eq(pages.projectId, projectId)");
  });

  it("filters to existing pages only before returning options (options.ts)", () => {
    expect(serviceSource).toContain("classifyProjectPageLifecycle");
    expect(serviceSource).toContain("findLiveSitemapMembershipUrlSet");
  });
});
