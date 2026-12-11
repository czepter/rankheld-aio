import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireMcpBearerAuth } from "#server/utils/mcp/auth";
import { mcpRetryAfterSeconds } from "#server/utils/mcp/user/rate-limit";
import { handleUserMcpRequest, __setUserMcpManagerForTests } from "../session";

vi.mock("#server/utils/mcp/auth", () => ({ requireMcpBearerAuth: vi.fn() }));
vi.mock("#server/utils/mcp/user/rate-limit", () => ({
  mcpRetryAfterSeconds: vi.fn(async () => null),
}));
vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: vi.fn(() => ({ kind: "store" })),
}));
vi.mock("#server/utils/mcp/oauth-runtime", () => ({
  getMcpTokenIssuerOptions: vi.fn(() => ({ kind: "token-options" })),
}));

function ev(method: string, headers: Record<string, string>, body?: unknown) {
  return {
    method,
    node: { req: { method, headers }, res: {} },
    _body: body,
    context: {},
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { betterAuthUrl: "https://rankheld.example.com" },
  }));
  vi.stubGlobal(
    "getHeader",
    (
      event: { node: { req: { headers: Record<string, string> } } },
      name: string,
    ) => event.node.req.headers[name.toLowerCase()],
  );
  vi.stubGlobal("readBody", async (event: { _body?: unknown }) => event._body);
  vi.stubGlobal(
    "setResponseStatus",
    (event: { node: { res: { statusCode?: number } } }, code: number) => {
      event.node.res.statusCode = code;
    },
  );
});

describe("handleUserMcpRequest", () => {
  it("429 with Retry-After when the user is over the request limit", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "busy",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    vi.mocked(mcpRetryAfterSeconds).mockResolvedValueOnce(1);
    const setResponseHeader = vi.fn();
    vi.stubGlobal("setResponseHeader", setResponseHeader);
    const getOrCreateTransport = vi.fn();
    __setUserMcpManagerForTests({ getOrCreateTransport } as never);
    const res = ev("POST", {}, { jsonrpc: "2.0", id: 1, method: "tools/list" });

    await handleUserMcpRequest(res);

    expect(res.node.res.statusCode).toBe(429);
    expect(setResponseHeader).toHaveBeenCalledWith(res, "retry-after", 1);
    expect(getOrCreateTransport).not.toHaveBeenCalled();
  });

  it("propagates a 401 (with WWW-Authenticate) when auth fails", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockRejectedValue(
      Object.assign(new Error("Missing MCP bearer token"), {
        statusCode: 401,
        headers: { "WWW-Authenticate": 'Bearer resource_metadata="x"' },
      }),
    );
    await expect(handleUserMcpRequest(ev("POST", {}))).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("403 when the session owner differs from the token user", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "intruder",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const handleRequest = vi.fn();
    __setUserMcpManagerForTests({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: {
          kind: "user",
          userId: "owner",
          clientId: "c1",
          scopes: [],
        },
      }),
      getOrCreateTransport: vi
        .fn()
        .mockResolvedValue({ transport: { handleRequest }, sessionId: "s1" }),
      close: vi.fn(),
    } as never);
    const res = ev(
      "POST",
      { "mcp-session-id": "s1" },
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
    );
    await handleUserMcpRequest(res).catch(() => {});
    expect(handleRequest).not.toHaveBeenCalled();
    expect(res.node.res.statusCode).toBe(403);
  });

  it("403 on DELETE when the session owner differs from the token user, and does not close the session", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "intruder",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const close = vi.fn();
    __setUserMcpManagerForTests({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: {
          kind: "user",
          userId: "owner",
          clientId: "c1",
          scopes: [],
        },
      }),
      getOrCreateTransport: vi.fn(),
      close,
    } as never);
    const res = ev("DELETE", { "mcp-session-id": "s1" });
    await handleUserMcpRequest(res).catch(() => {});
    expect(close).not.toHaveBeenCalled();
    expect(res.node.res.statusCode).toBe(403);
  });

  it("400 on GET without an Mcp-Session-Id, without provisioning a session", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "owner",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const getOrCreateTransport = vi.fn();
    __setUserMcpManagerForTests({
      lookupRecord: vi.fn(),
      getOrCreateTransport,
      close: vi.fn(),
    } as never);
    const res = ev("GET", {});
    await handleUserMcpRequest(res).catch(() => {});
    expect(getOrCreateTransport).not.toHaveBeenCalled();
    expect(res.node.res.statusCode).toBe(400);
  });

  it("404 + evicts the local transport when the session record is gone (null-record hijack guard)", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "attacker",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const close = vi.fn().mockResolvedValue(undefined);
    const getOrCreateTransport = vi.fn();
    __setUserMcpManagerForTests({
      lookupRecord: vi.fn().mockResolvedValue(null),
      getOrCreateTransport,
      close,
    } as never);
    const res = ev(
      "POST",
      { "mcp-session-id": "victim-session" },
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
    );
    await handleUserMcpRequest(res).catch(() => {});
    expect(close).toHaveBeenCalledWith("victim-session");
    expect(getOrCreateTransport).not.toHaveBeenCalled();
    expect(res.node.res.statusCode).toBe(404);
  });

  it("403 when the token's clientId differs from the session record's clientId (same userId)", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "owner",
      clientId: "other-client",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const getOrCreateTransport = vi.fn();
    __setUserMcpManagerForTests({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: {
          kind: "user",
          userId: "owner",
          clientId: "c1",
          scopes: [],
        },
      }),
      getOrCreateTransport,
      close: vi.fn(),
    } as never);
    const res = ev(
      "POST",
      { "mcp-session-id": "s1" },
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
    );
    await handleUserMcpRequest(res).catch(() => {});
    expect(getOrCreateTransport).not.toHaveBeenCalled();
    expect(res.node.res.statusCode).toBe(403);
  });

  it("valid POST with a matching-owner (userId + clientId) session serves the request", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "owner",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const handleRequest = vi.fn();
    __setUserMcpManagerForTests({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: {
          kind: "user",
          userId: "owner",
          clientId: "c1",
          scopes: [],
        },
      }),
      getOrCreateTransport: vi
        .fn()
        .mockResolvedValue({ transport: { handleRequest }, sessionId: "s1" }),
      close: vi.fn(),
    } as never);
    const res = ev(
      "POST",
      { "mcp-session-id": "s1" },
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
    );
    await handleUserMcpRequest(res);
    expect(handleRequest).toHaveBeenCalledTimes(1);
    expect(res.node.res.statusCode).toBeUndefined();
  });

  it("closes a matching-owner session on DELETE and returns 204", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "owner",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const close = vi.fn().mockResolvedValue(undefined);
    __setUserMcpManagerForTests({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: {
          kind: "user",
          userId: "owner",
          clientId: "c1",
          scopes: [],
        },
      }),
      getOrCreateTransport: vi.fn(),
      close,
    } as never);
    const res = ev("DELETE", { "mcp-session-id": "s1" });
    await handleUserMcpRequest(res).catch(() => {});
    expect(close).toHaveBeenCalledWith("s1");
    expect(res.node.res.statusCode).toBe(204);
  });

  const session = (scopes: string[]) => ({
    principal: { kind: "user", userId: "owner", clientId: "c1", scopes },
  });
  const token = (scopes: string[]) =>
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "owner",
      clientId: "c1",
      scopes,
      resource: "r",
      tokenId: "t1",
    });

  it.each([
    ["lost a scope", ["a"]],
    ["gained a scope", ["a", "b", "c"]],
  ])(
    "404 + closes the session when the token %s since initialize",
    async (_label, scopes) => {
      token(scopes);
      const close = vi.fn().mockResolvedValue(undefined);
      const getOrCreateTransport = vi.fn();
      __setUserMcpManagerForTests({
        lookupRecord: vi.fn().mockResolvedValue(session(["a", "b"])),
        getOrCreateTransport,
        close,
      } as never);
      const res = ev("POST", { "mcp-session-id": "s1" }, {});
      await handleUserMcpRequest(res);
      expect(close).toHaveBeenCalledWith("s1");
      expect(getOrCreateTransport).not.toHaveBeenCalled();
      expect(res.node.res.statusCode).toBe(404);
    },
  );

  it("keeps the session when the same scopes arrive in another order", async () => {
    token(["b", "a"]);
    const handleRequest = vi.fn();
    const close = vi.fn();
    __setUserMcpManagerForTests({
      lookupRecord: vi.fn().mockResolvedValue(session(["a", "b"])),
      getOrCreateTransport: vi
        .fn()
        .mockResolvedValue({ transport: { handleRequest }, sessionId: "s1" }),
      close,
    } as never);
    await handleUserMcpRequest(ev("POST", { "mcp-session-id": "s1" }, {}));
    expect(close).not.toHaveBeenCalled();
    expect(handleRequest).toHaveBeenCalledTimes(1);
  });
});
