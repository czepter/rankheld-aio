import { describe, expect, it } from "vitest";

import { redactError, redactPath } from "../redact-path";

describe("redactPath", () => {
  it.each([
    ["/invite/abc123", "/invite/[token]"],
    ["/en/invite/abc123", "/en/invite/[token]"],
    ["/api/invitations/abc123", "/api/invitations/[token]"],
    ["/api/invitations/accept", "/api/invitations/accept"],
    ["/api/projects/p/invitations/i1", "/api/projects/p/invitations/i1"],
    ["/api/teams/t1/invitations/i1", "/api/teams/t1/invitations/i1"],
    ["/api/teams/t1/invitations", "/api/teams/t1/invitations"],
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
    ...["#invite=", "?invite=", "%23invite%3D", "%2523invite%253D"].map(
      (form) => [
        `/register${form}${"a1-_".repeat(10)}abc&x=1`,
        `/register${form}[token]&x=1`,
      ],
    ),
    ["/register?invite=no", "/register?invite=no"],
  ])("%s -> %s", (path, expected) => {
    expect(redactPath(path)).toBe(expected);
  });
});

describe("redactError", () => {
  const TOKEN = "tok_ABC-123_xyz";

  function nuxt404(path: string) {
    const error = Object.assign(new Error(`Page not found: ${path}`), {
      statusCode: 404,
      statusMessage: `Page not found: ${path}`,
      data: { path, nested: { url: `https://x.example${path}?a=1` } },
    });
    error.stack = `Error: Page not found: ${path}\n    at render (file.js:1:1)`;
    return error;
  }

  it.each([
    `/de/invite/${TOKEN}`,
    `/invite/${TOKEN}/x`,
    `/api/invitations/${TOKEN}/x`,
  ])("removes the token from every field of %s", (path) => {
    const original = nuxt404(path);
    const safe = redactError(original) as ReturnType<typeof nuxt404>;

    expect(
      JSON.stringify({ ...safe, m: safe.message, s: safe.stack }),
    ).not.toContain(TOKEN);
    expect(safe.message).toContain("[token]");
    expect(safe.statusMessage).toContain("[token]");
    expect(safe.data.path).toContain("[token]");
    expect(safe.data.nested.url).toContain("[token]");
    expect(safe.statusCode).toBe(404);
    expect(safe).toBeInstanceOf(Error);
  });

  it("keeps the stack, redacted", () => {
    class QueryError extends Error {
      constructor(message: string) {
        super(message);
        Error.captureStackTrace(this, QueryError);
      }
    }
    for (const original of [
      new Error(`Page not found: /invite/${TOKEN}`),
      new QueryError(`Page not found: /invite/${TOKEN}`),
      nuxt404(`/invite/${TOKEN}/x`),
    ]) {
      const safe = redactError(original) as Error;
      expect(safe.stack).toMatch(/\n\s+at /);
      expect(safe.stack).toContain("/invite/[token]");
      expect(safe.stack).not.toContain(TOKEN);
    }
  });

  it("leaves the original error alone", () => {
    const original = nuxt404(`/invite/${TOKEN}/x`);
    redactError(original);
    expect(original.message).toContain(TOKEN);
    expect(original.data.path).toContain(TOKEN);
  });

  it("follows cause and leaves other errors unchanged", () => {
    const wrapped = new Error("outer", {
      cause: nuxt404(`/invite/${TOKEN}/x`),
    });
    const safe = redactError(wrapped) as Error & { cause: Error };
    expect(safe.cause.message).not.toContain(TOKEN);

    const plain = new Error("boom");
    expect((redactError(plain) as Error).message).toBe("boom");
    expect(redactError("/invite/abc")).toBe("/invite/[token]");
    expect(redactError(undefined)).toBeUndefined();
  });
});
