import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  projectKeywordQueryId,
  projectKeywordQueryPath,
} from "~~/shared/utils/project-keyword-query-paths";

const sourcePath = fileURLToPath(
  new URL(
    "../../../shared/utils/project-keyword-query-paths.ts",
    import.meta.url,
  ),
);

describe("projectKeywordQueryPath", () => {
  it("links to the keyword query id instead of the raw query text", () => {
    const id = projectKeywordQueryId(
      "ixl917hwg11o0ap0a1ga3770",
      "kreuzgewölbe schöngleina",
    );

    expect(id).toBe("04566f6c55e19a05");
    expect(id).not.toContain("kreuz");
    expect(id).not.toContain(" ");
    expect(
      projectKeywordQueryPath("ixl917hwg11o0ap0a1ga3770", {
        id,
        query: "kreuzgewölbe schöngleina",
      }),
    ).toBe(`/project/ixl917hwg11o0ap0a1ga3770/search-console/keywords/${id}`);
  });

  it("does not build an undefined keyword query path when the id is missing", () => {
    expect(() =>
      projectKeywordQueryPath("ixl917hwg11o0ap0a1ga3770", {
        id: "",
        query: "kreuzgewölbe schöngleina",
      }),
    ).toThrow("Keyword query CUID is required");
  });

  it("keeps the shared helper source compatible with the es2019 build target", () => {
    const source = readFileSync(sourcePath, "utf8");

    expect(source).not.toMatch(/\b(?:0x[\da-f]+|\d+)n\b/i);
  });
});
