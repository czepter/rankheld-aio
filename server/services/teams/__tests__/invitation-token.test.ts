import { describe, expect, it } from "vitest";

import { hashInvitationToken, newInvitationToken } from "../invitation-token";

describe("invitation token", () => {
  it("carries 256 bits and is url safe", () => {
    const { token } = newInvitationToken();
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("is different every time", () => {
    const seen = new Set(
      Array.from({ length: 50 }, () => newInvitationToken().token),
    );
    expect(seen.size).toBe(50);
  });

  it("keeps only the SHA-256, never the token", () => {
    const { token, sha256 } = newInvitationToken();
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256).toBe(hashInvitationToken(token));
    expect(sha256).not.toContain(token);
  });
});
