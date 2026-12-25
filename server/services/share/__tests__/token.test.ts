import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { hashShareToken, isShareToken, newShareToken } from "../token";

describe("share token", () => {
  it("is 256 random bits and hashed with SHA-256", () => {
    const first = newShareToken();
    const second = newShareToken();
    expect(first.token).not.toBe(second.token);
    expect(Buffer.from(first.token, "base64url")).toHaveLength(32);
    expect(first.sha256).toBe(
      createHash("sha256").update(first.token).digest("hex"),
    );
    expect(first.sha256).toBe(hashShareToken(first.token));
    expect(isShareToken(first.token)).toBe(true);
  });

  it.each(["", "abc", `${"a".repeat(42)}!`, "a".repeat(44)])(
    "refuses %j as a token",
    (value) => {
      expect(isShareToken(value)).toBe(false);
    },
  );
});
