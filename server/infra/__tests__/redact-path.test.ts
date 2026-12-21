import { describe, expect, it } from "vitest";

import { redactPath } from "../redact-path";

describe("redactPath", () => {
  it.each([
    ["/invite/abc123", "/invite/[token]"],
    ["/en/invite/abc123", "/en/invite/[token]"],
    ["/api/invitations/abc123", "/api/invitations/[token]"],
    ["/api/invitations/accept", "/api/invitations/accept"],
    ["/api/projects/p/invitations/i1", "/api/projects/p/invitations/i1"],
    ["/dashboard", "/dashboard"],
  ])("%s -> %s", (path, expected) => {
    expect(redactPath(path)).toBe(expected);
  });
});
