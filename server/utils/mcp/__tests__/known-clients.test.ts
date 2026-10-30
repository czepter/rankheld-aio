import { describe, expect, it } from "vitest";

import { matchKnownOrigin } from "#server/utils/mcp/known-clients";

const CLAUDE_CB = ["https://claude.ai/api/mcp/auth_callback"];

describe("matchKnownOrigin", () => {
  it("matches a known origin header exactly", () => {
    expect(matchKnownOrigin("https://claude.ai", CLAUDE_CB)).toBe("Claude");
  });

  it("matches a known origin from a full referer URL with a path", () => {
    expect(matchKnownOrigin("https://claude.ai/some/path?x=1", CLAUDE_CB)).toBe(
      "Claude",
    );
  });

  it("does not match on substring", () => {
    expect(
      matchKnownOrigin("https://not-claude.ai.evil.com", CLAUDE_CB),
    ).toBeNull();
    expect(
      matchKnownOrigin("https://evil.com/?redirect=claude.ai", CLAUDE_CB),
    ).toBeNull();
  });

  it("returns null for unknown, missing, or malformed values", () => {
    expect(
      matchKnownOrigin("https://unknown-client.example.com", CLAUDE_CB),
    ).toBeNull();
    expect(matchKnownOrigin(undefined, CLAUDE_CB)).toBeNull();
    expect(matchKnownOrigin("not a url", CLAUDE_CB)).toBeNull();
  });

  it("requires every redirect_uri to belong to the known client", () => {
    const origin = "https://claude.ai";
    expect(
      matchKnownOrigin(origin, ["https://attacker.example/cb"]),
    ).toBeNull();
    expect(
      matchKnownOrigin(origin, [...CLAUDE_CB, "https://attacker.example/cb"]),
    ).toBeNull();
    expect(matchKnownOrigin(origin, [])).toBeNull();
    expect(matchKnownOrigin(origin, undefined)).toBeNull();
  });
});
