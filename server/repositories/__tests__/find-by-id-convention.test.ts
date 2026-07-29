import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const REPO_DIR = fileURLToPath(new URL("..", import.meta.url));

function repositoryFiles(): string[] {
  return readdirSync(REPO_DIR)
    .filter((entry) => entry.endsWith(".repo.ts"))
    .map((entry) => join(REPO_DIR, entry));
}

/**
 * The negative lookahead in the pattern is not cosmetic: without it,
 * `findByIdempotencyKey` matches `findById\w*` and gets reported as an
 * offender, which is a different operation with a legitimately different
 * signature. The rule is about `findById` and its `findById<Qualifier>`
 * variants, nothing else.
 *
 * `findById` meant two different things depending on which repository you
 * opened: gsc-connection.repo.ts and page.repo.ts returned `| null` on
 * not-found, serp-keyword.repo.ts and user.repo.ts returned `| undefined`.
 * Same name, same operation, two sentinels — so every caller had to read the
 * callee to know which absence check was correct, and `if (!row)` happening
 * to cover both is what let the split survive unnoticed.
 *
 * `| null` won because it was already the majority. This test is what stops
 * the next `findById` from picking the other one; without it the convention
 * is a paragraph in a commit message.
 */
describe("repository findById convention", () => {
  it("returns `| null` on not-found, never `| undefined`", () => {
    const offenders: string[] = [];

    for (const file of repositoryFiles()) {
      const src = readFileSync(file, "utf8");
      const pattern =
        /export async function (findById(?![a-z])\w*)\([^)]*\)\s*:\s*Promise<([^>]*)>/gs;
      for (const match of src.matchAll(pattern)) {
        const [, name = "", returnType = ""] = match;
        if (returnType.includes("undefined")) {
          offenders.push(`${file.split("/").pop()}#${name}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("actually finds the findById declarations it is scanning (not vacuous)", () => {
    // Without this, a regex that stopped matching — a reformat putting the
    // return type on its own line, say — would make the assertion above pass
    // forever while checking nothing.
    const found = repositoryFiles().flatMap((file) => {
      const src = readFileSync(file, "utf8");
      return [
        ...src.matchAll(
          /export async function (findById(?![a-z])\w*)\([^)]*\)\s*:\s*Promise<([^>]*)>/gs,
        ),
      ].map((m) => `${file.split("/").pop()}#${m[1]}`);
    });

    expect(found.length).toBeGreaterThanOrEqual(4);
    expect(found).toContain("serp-keyword.repo.ts#findById");
    expect(found).toContain("user.repo.ts#findById");
    expect(found).toContain("gsc-connection.repo.ts#findById");
  });
});
