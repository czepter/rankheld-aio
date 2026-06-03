import { describe, expect, it } from "vitest";

import { deriveName } from "../derive-name";

describe("deriveName", () => {
  it("splits the local-part on dots and title-cases tokens", () => {
    expect(deriveName("chr.zepter@gmail.com")).toBe("Chr Zepter");
  });

  it("handles a single-token local-part", () => {
    expect(deriveName("bob@example.com")).toBe("Bob");
  });

  it("splits on underscores, plus tags and hyphens", () => {
    expect(deriveName("jane_doe@example.com")).toBe("Jane Doe");
    expect(deriveName("john+newsletter@example.com")).toBe("John Newsletter");
    expect(deriveName("mary-jane@example.com")).toBe("Mary Jane");
  });

  it("keeps digits and lower-cases the remainder of a token", () => {
    expect(deriveName("USER123@example.com")).toBe("User123");
  });

  it("title-cases a single character", () => {
    expect(deriveName("a@example.com")).toBe("A");
  });

  it("falls back to the full email when there is no local-part", () => {
    expect(deriveName("@example.com")).toBe("@example.com");
  });
});
