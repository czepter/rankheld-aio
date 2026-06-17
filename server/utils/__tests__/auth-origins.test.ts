import { describe, expect, it } from "vitest";

import { buildTrustedOrigins } from "#server/utils/auth-origins";

describe("buildTrustedOrigins", () => {
  it("trusts the matching loopback host for localhost base URLs", () => {
    expect(
      buildTrustedOrigins({
        baseURL: "http://localhost:9999",
      }),
    ).toEqual(["http://localhost:9999", "http://127.0.0.1:9999"]);
  });

  it("trusts the matching loopback host for 127.0.0.1 base URLs", () => {
    expect(
      buildTrustedOrigins({
        baseURL: "http://127.0.0.1:9999",
      }),
    ).toEqual(["http://127.0.0.1:9999", "http://localhost:9999"]);
  });

  it("deduplicates explicit extra origins", () => {
    expect(
      buildTrustedOrigins({
        baseURL: "https://app.example.com",
        extraOrigins: "https://app.example.com, https://www.example.com",
      }),
    ).toEqual(["https://app.example.com", "https://www.example.com"]);
  });
});
