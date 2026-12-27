import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";

const { handleUserMcpRequestMock, loggerErrorMock } = vi.hoisted(() => ({
  handleUserMcpRequestMock: vi.fn(),
  loggerErrorMock: vi.fn(),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: loggerErrorMock,
  }),
}));

vi.mock("#server/utils/mcp/user/session", () => ({
  handleUserMcpRequest: handleUserMcpRequestMock,
}));

vi.mock("#server/services/performance/keyword-target-change", () => ({
  TARGET_PAGE_REFUSED_CODE: "target_page_refused",
}));

type EndpointMethod = "GET" | "POST" | "DELETE";

async function loadHandler(method: EndpointMethod = "POST") {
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

  const endpoint =
    method === "GET"
      ? await import("../index.get")
      : method === "DELETE"
        ? await import("../index.delete")
        : await import("../index.post");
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

  it.each<EndpointMethod>(["GET", "POST", "DELETE"])(
    "%s /api/mcp hides unexpected Redis host/port errors behind a generic 500 and logs details",
    async (method) => {
      const redisError = new Error("connect ECONNREFUSED 10.0.1.42:6379");
      handleUserMcpRequestMock.mockRejectedValue(redisError);
      const { handler } = await loadHandler(method);

      const rejection = (await handler({} as never).catch(
        (error: unknown) => error,
      )) as { statusCode?: number; message?: string };

      expect(rejection.statusCode).toBe(500);
      expect(rejection.message).toBe("An unexpected error occurred.");
      expect(rejection.message).not.toContain("10.0.1.42");
      expect(rejection.message).not.toContain("6379");
      expect(rejection.message).not.toContain("ECONNREFUSED");
      expect(loggerErrorMock).toHaveBeenCalledWith(
        expect.objectContaining({ err: redisError }),
        expect.any(String),
      );
    },
  );

  it.each<EndpointMethod>(["GET", "POST", "DELETE"])(
    "%s /api/mcp preserves intentional 4xx errors unchanged",
    async (method) => {
      const authError = new Error("Invalid MCP bearer token") as Error & {
        statusCode: number;
        headers: Record<string, string>;
      };
      authError.statusCode = 401;
      authError.headers = {
        "WWW-Authenticate": 'Bearer error="invalid_token"',
      };
      handleUserMcpRequestMock.mockRejectedValue(authError);
      const { handler, setHeaderCalls } = await loadHandler(method);

      await expect(handler({} as never)).rejects.toMatchObject({
        statusCode: 401,
        message: "Invalid MCP bearer token",
      });
      expect(setHeaderCalls).toContainEqual([
        "WWW-Authenticate",
        'Bearer error="invalid_token"',
      ]);
      expect(loggerErrorMock).not.toHaveBeenCalled();
    },
  );
});
