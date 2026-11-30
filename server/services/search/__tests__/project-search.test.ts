import { describe, expect, it, vi } from "vitest";

/* The pure helpers; the queries are covered by the endpoint's itest. */
vi.mock("#server/repositories/page.repo", () => ({}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({}));
vi.mock("#server/services/projects/ownership", () => ({}));

const { containsPattern, parseSearchTerm } =
  await import("#server/services/search/project-search");

describe("the search term", () => {
  it("is trimmed and 2 to 100 characters long", () => {
    expect(parseSearchTerm("  ab ")).toBe("ab");
    expect(parseSearchTerm("a".repeat(100))).toHaveLength(100);
    for (const bad of ["", "a", " a ", "a".repeat(101)]) {
      expect(() => parseSearchTerm(bad), bad).toThrow("Invalid search term");
    }
  });

  it("is one string without control characters", () => {
    for (const bad of [undefined, null, ["ab", "cd"], 12, "a\u0000b", "a\nb"]) {
      expect(() => parseSearchTerm(bad)).toThrow("Invalid search term");
    }
  });

  it("is matched literally", () => {
    expect(containsPattern("100%_a\\b")).toBe("%100\\%\\_a\\\\b%");
    expect(containsPattern("plain term")).toBe("%plain term%");
  });
});
