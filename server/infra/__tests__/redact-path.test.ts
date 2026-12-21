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
    ["/api/invitations/accept?x=1", "/api/invitations/accept?x=1"],
    ["/invite/ab-C_1/_payload.json", "/invite/[token]/_payload.json"],
    [
      "https://app.example/en/invite/abc123?x=1",
      "https://app.example/en/invite/[token]?x=1",
    ],
    ["GET /api/invitations/abc123", "GET /api/invitations/[token]"],
    [
      "/verify-email?callbackURL=%2Finvite%2Fabc123&x=1",
      "/verify-email?callbackURL=%2Finvite%2F[token]&x=1",
    ],
    [
      "/__nuxt_error?url=%252Fapi%252Finvitations%252Fabc123",
      "/__nuxt_error?url=%252Fapi%252Finvitations%252F[token]",
    ],
  ])("%s -> %s", (path, expected) => {
    expect(redactPath(path)).toBe(expected);
  });
});
