import { describe, expect, it } from "vitest";

import { matchKnownOrigin } from "#server/utils/mcp/known-clients";

describe("matchKnownOrigin", () => {
  it("matches a known origin header exactly", () => {
    expect(matchKnownOrigin("https://claude.ai")).toBe("Claude");
  });

  it("matches a known origin from a full referer URL with a path", () => {
    expect(matchKnownOrigin("https://claude.ai/some/path?x=1")).toBe(
      "Claude",
    );
  });

  it("does not match on substring", () => {
    expect(matchKnownOrigin("https://not-claude.ai.evil.com")).toBeNull();
    expect(matchKnownOrigin("https://evil.com/?redirect=claude.ai")).toBeNull();
  });

  it("returns null for unknown, missing, or malformed values", () => {
    expect(matchKnownOrigin("https://unknown-client.example.com")).toBeNull();
    expect(matchKnownOrigin(undefined)).toBeNull();
    expect(matchKnownOrigin("not a url")).toBeNull();
  });
});
