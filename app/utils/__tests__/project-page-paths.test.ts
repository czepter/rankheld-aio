import { describe, expect, it } from "vitest";
import { projectPagePath } from "../project-page-paths";

describe("projectPagePath", () => {
  it("links to the page cuid instead of the page url", () => {
    expect(
      projectPagePath("ixl917hwg11o0ap0a1ga3770", {
        id: "page-cuid-home",
        url: "https://50mm-freunde.de/",
      }),
    ).toBe("/project/ixl917hwg11o0ap0a1ga3770/search-console/pages/page-cuid-home");
  });

  it("does not build an undefined page path when the page cuid is missing", () => {
    expect(() =>
      projectPagePath("ixl917hwg11o0ap0a1ga3770", {
        id: "",
        url: "https://50mm-freunde.de/",
      }),
    ).toThrow("Page CUID is required");
  });
});
