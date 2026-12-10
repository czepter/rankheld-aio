import { describe, expect, it } from "vitest";

import {
  deleteConfirmationTarget,
  matchesDeleteConfirmation,
} from "../project-delete-confirmation";

describe("project delete confirmation", () => {
  it("asks for the domain, then the name, then the id", () => {
    expect(
      deleteConfirmationTarget({ domain: "example.com", name: "Shop" }, "abc"),
    ).toBe("example.com");
    expect(deleteConfirmationTarget({ domain: "", name: "Shop" }, "abc")).toBe(
      "Shop",
    );
    expect(deleteConfirmationTarget({ domain: " ", name: "" }, "abc")).toBe(
      "abc",
    );
    expect(deleteConfirmationTarget(null, "abc")).toBe("abc");
  });

  it("matches the typed value trimmed and case-insensitively", () => {
    expect(matchesDeleteConfirmation("  Example.COM ", "example.com")).toBe(
      true,
    );
    expect(matchesDeleteConfirmation("example.co", "example.com")).toBe(false);
    expect(matchesDeleteConfirmation("", "")).toBe(false);
  });
});
