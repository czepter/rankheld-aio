import { describe, expect, it } from "vitest";

import { maskEmail } from "../invitations";

describe("maskEmail", () => {
  it("keeps the first letter and the domain", () => {
    expect(maskEmail("person@example.com")).toBe("p***@example.com");
  });

  it("hides an address it cannot split", () => {
    expect(maskEmail("nonsense")).toBe("***");
    expect(maskEmail("@example.com")).toBe("***");
  });
});
