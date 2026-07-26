import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#server/utils/mcp/auth", () => ({ requireMcpBearerAuth: vi.fn() }));
vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: vi.fn(() => ({ kind: "store" })),
}));
vi.mock("#server/utils/mcp/oauth-runtime", () => ({
  getMcpTokenIssuerOptions: vi.fn(() => ({ kind: "token-options" })),
}));

import { requireMcpBearerAuth } from "#server/utils/mcp/auth";
import { handleUserMcpRequest, __setUserMcpManagerForTests } from "../session";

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
    (event: { node: { req: { headers: Record<string, string> } } }, name: string) =>
      event.node.req.headers[name.toLowerCase()],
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
        principal: { kind: "user", userId: "owner", clientId: "c1", scopes: [] },
      }),
      getOrCreateTransport: vi
        .fn()
        .mockResolvedValue({ transport: { handleRequest }, sessionId: "s1" }),
      close: vi.fn(),
    } as never);
    const res = ev("POST", { "mcp-session-id": "s1" }, { jsonrpc: "2.0", id: 1, method: "tools/list" });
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
        principal: { kind: "user", userId: "owner", clientId: "c1", scopes: [] },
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
        principal: { kind: "user", userId: "owner", clientId: "c1", scopes: [] },
      }),
      getOrCreateTransport: vi.fn(),
      close,
    } as never);
    const res = ev("DELETE", { "mcp-session-id": "s1" });
    await handleUserMcpRequest(res).catch(() => {});
    expect(close).toHaveBeenCalledWith("s1");
    expect(res.node.res.statusCode).toBe(204);
  });
});
