import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";

// index.post.ts relies on Nitro's ambient auto-imports (`defineEventHandler`,
// `createError`, `setHeader`) rather than an explicit `h3` import, so those
// globals are stubbed directly — same pattern as
// server/api/oauth/__tests__/client-info.test.ts. `#server/utils/mcp/user/session`
// is mocked because it has import-time side effects (Redis, Postgres-backed
// OAuth store) unavailable in a unit test; only `handleUserMcpRequest` is
// exercised here, and it's swapped in per test.
const handleUserMcpRequestMock = vi.fn();

vi.mock("#server/utils/mcp/user/session", () => ({
  handleUserMcpRequest: handleUserMcpRequestMock,
}));

async function loadHandler() {
  const setHeaderCalls: Array<[string, string]> = [];
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("setHeader", (_event: unknown, key: string, value: string) => {
    setHeaderCalls.push([key, value]);
  });
  vi.stubGlobal("createError", (input: unknown) => {
    const error = new Error("http error");
    Object.assign(error, input);
    return error;
  });

  const endpoint = await import("../index.post");
  return { handler: endpoint.default, setHeaderCalls };
}

describe("POST /api/mcp error boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("does not leak a non-404 ServiceError's internal message to the client", async () => {
    const internalDetail = "internal: raw SQL detail the client must never see";
    handleUserMcpRequestMock.mockRejectedValue(
      new ServiceError(403, internalDetail),
    );
    const { handler } = await loadHandler();

    await expect(handler({} as never)).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(handler({} as never)).rejects.not.toMatchObject({
      message: internalDetail,
    });
  });

  it("produces the same client-visible result for a 404 ServiceError as today", async () => {
    handleUserMcpRequestMock.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );
    const { handler } = await loadHandler();

    await expect(handler({} as never)).rejects.toMatchObject({
      statusCode: 404,
      message: "Project not found",
    });
  });

  it("degrades an unmapped ServiceError status to a generic message", async () => {
    handleUserMcpRequestMock.mockRejectedValue(
      new ServiceError(422, "some internal validation detail"),
    );
    const { handler } = await loadHandler();

    const rejection = await handler({} as never).catch(
      (error: unknown) => error,
    );
    expect((rejection as { statusCode?: number }).statusCode).toBe(500);
    expect((rejection as { message?: string }).message).not.toContain(
      "internal validation detail",
    );
  });

  it("keeps today's behavior for a non-ServiceError auth error (statusCode + headers pass through)", async () => {
    const authError = new Error("Missing MCP bearer token") as Error & {
      statusCode: number;
      headers: Record<string, string>;
    };
    authError.statusCode = 401;
    authError.headers = { "WWW-Authenticate": 'Bearer resource_metadata="x"' };
    handleUserMcpRequestMock.mockRejectedValue(authError);
    const { handler, setHeaderCalls } = await loadHandler();

    await expect(handler({} as never)).rejects.toMatchObject({
      statusCode: 401,
      message: "Missing MCP bearer token",
    });
    expect(setHeaderCalls).toContainEqual([
      "WWW-Authenticate",
      'Bearer resource_metadata="x"',
    ]);
  });
});
