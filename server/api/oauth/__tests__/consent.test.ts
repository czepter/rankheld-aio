import { describe, expect, it } from "vitest";

import { originIsTrusted } from "#server/api/oauth/consent.post";

describe("originIsTrusted", () => {
  it("accepts a matching origin", () => {
    expect(
      originIsTrusted("https://aio.rankheld.de", "https://aio.rankheld.de"),
    ).toBe(true);
  });

  it("accepts a matching referer with a path", () => {
    expect(
      originIsTrusted(
        "https://aio.rankheld.de/oauth-consent?x=1",
        "https://aio.rankheld.de",
      ),
    ).toBe(true);
  });

  it("rejects a mismatched origin", () => {
    expect(originIsTrusted("https://evil.com", "https://aio.rankheld.de")).toBe(
      false,
    );
  });

  it("rejects a missing origin", () => {
    expect(originIsTrusted(undefined, "https://aio.rankheld.de")).toBe(false);
  });
});
