import { describe, expect, it } from "vitest";
import {
  projectKeywordQueryId,
  projectKeywordQueryPath,
} from "~~/shared/utils/project-keyword-query-paths";

describe("projectKeywordQueryPath", () => {
  it("links to the keyword query id instead of the raw query text", () => {
    const id = projectKeywordQueryId(
      "ixl917hwg11o0ap0a1ga3770",
      "kreuzgewölbe schöngleina",
    );

    expect(id).not.toContain("kreuz");
    expect(id).not.toContain(" ");
    expect(
      projectKeywordQueryPath("ixl917hwg11o0ap0a1ga3770", {
        id,
        query: "kreuzgewölbe schöngleina",
      }),
    ).toBe(`/project/ixl917hwg11o0ap0a1ga3770/keywords/${id}`);
  });

  it("does not build an undefined keyword query path when the id is missing", () => {
    expect(() =>
      projectKeywordQueryPath("ixl917hwg11o0ap0a1ga3770", {
        id: "",
        query: "kreuzgewölbe schöngleina",
      }),
    ).toThrow("Keyword query CUID is required");
  });
});
