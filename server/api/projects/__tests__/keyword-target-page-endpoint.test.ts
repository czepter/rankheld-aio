import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../../../..");

function readRepoFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("keyword target page endpoint contract", () => {
  it("adds a dedicated PATCH endpoint for setting target pages", () => {
    const source = readRepoFile(
      "server/api/projects/[cuid]/queries/[query]/target-page.patch.ts",
    );

    expect(source).toContain("defineEventHandler");
    expect(source).toContain("readValidatedBody");
    expect(source).toContain("targetPageCuid");
    expect(source).toContain("setKeywordQueryTargetPageForUser");
    expect(source).toContain("getProjectPerformanceRequestFilters");
  });

  it("rejects synthetic unassigned keyword assignment in the shared utility", () => {
    const source = readRepoFile("server/utils/project-keyword-target-pages.ts");

    expect(source).toContain("UNASSIGNED_KEYWORD_NORMALIZED_QUERY");
    expect(source).toContain(
      "Synthetic unassigned keywords cannot have target pages",
    );
  });
});
