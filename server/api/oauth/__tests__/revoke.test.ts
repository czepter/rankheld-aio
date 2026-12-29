import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revokeRefreshToken: vi.fn(async () => {}),
}));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: () => ({
    revokeRefreshToken: mocks.revokeRefreshToken,
  }),
}));

describe("POST /api/oauth/revoke (N-3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function setupGlobals(body: unknown) {
    vi.stubGlobal("defineEventHandler", (h: unknown) => h);
    vi.stubGlobal("readBody", async () => body);
    vi.stubGlobal("createError", (input: Record<string, unknown>) =>
      Object.assign(new Error(String(input.message ?? "error")), input),
    );
  }

  it.each([undefined, null, "", "not-an-object", [], {}])(
    "returns 400 (never 500) when body is %j",
    async (badBody) => {
      setupGlobals(badBody);
      const { default: handler } = await import("../revoke.post");

      await expect(handler({} as never)).rejects.toMatchObject({
        statusCode: 400,
        message: "token is required",
      });
      expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
    },
  );

  it("revokes the hashed refresh token when a non-empty token is provided", async () => {
    setupGlobals({ token: "rt_secret_token" });
    const { default: handler } = await import("../revoke.post");

    const result = await handler({} as never);
    expect(result).toEqual({ ok: true });
    expect(mocks.revokeRefreshToken).toHaveBeenCalledTimes(1);
  });
});
