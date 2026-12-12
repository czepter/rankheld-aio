import { describe, expect, it } from "vitest";

import { domainKeyOf } from "../domain-key";

describe("domainKeyOf", () => {
  it("lower-cases and converts an international name to ASCII", () => {
    expect(domainKeyOf("Müller.DE")).toBe("xn--mller-kva.de");
    expect(domainKeyOf("xn--mller-kva.de")).toBe("xn--mller-kva.de");
    expect(domainKeyOf("Example.COM.")).toBe("example.com");
  });

  it("keeps www: it is part of the name the provider holds", () => {
    expect(domainKeyOf("www.example.com")).toBe("www.example.com");
  });

  it("is null for anything that is not a bare host", () => {
    for (const bad of [
      "",
      "  ",
      "https://example.com",
      "example.com/path",
      "user@example.com",
      "example.com:8080",
      "a b.com",
      null,
      undefined,
    ]) {
      expect(domainKeyOf(bad)).toBeNull();
    }
  });
});
