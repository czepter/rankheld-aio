import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../../..");

function readServerFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("upsertKeywordQueriesChunk source contract", () => {
  it("does not derive or overwrite user target-page assignments during GSC refresh", () => {
    const source = readServerFile("server/repositories/keyword-query.repo.ts");

    expect(source).not.toContain("targetPageId: row.targetPageId");
    expect(source).not.toContain("targetPageUrl: row.targetPageUrl");
    expect(source).not.toContain(
      "targetPageId: sql.raw(`EXCLUDED.target_page_id`)",
    );
    expect(source).not.toContain(
      "targetPageUrl: sql.raw(`EXCLUDED.target_page_url`)",
    );
  });
});
