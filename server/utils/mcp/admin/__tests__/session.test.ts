import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import { signMcpAccessToken } from "#server/utils/mcp/token";
import { AdminMcpAuthError } from "#server/utils/mcp/admin/auth";
import { SessionNotFoundHere } from "#server/utils/mcp/sdk/session-manager";
import type { McpSessionManager } from "#server/utils/mcp/sdk/session-manager";
import {
  __setAdminMcpManagerForTests,
  handleAdminMcpRequest,
  respondToAdminMcpError,
} from "../session";

// The OAuth path reads the client/consent store and the user's live role; both
// would open a real Postgres pool at import time, so they are mocked.
const { findClientMock, findActiveConsentMock, isActiveAdminUserMock } =
  vi.hoisted(() => ({
    findClientMock: vi.fn(),
    findActiveConsentMock: vi.fn(),
    isActiveAdminUserMock: vi.fn(),
  }));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: () => ({
    findClient: findClientMock,
    findActiveConsent: findActiveConsentMock,
  }),
}));
vi.mock("#server/services/mcp/admin-access", () => ({
  isActiveAdminUser: isActiveAdminUserMock,
}));

const BASE_URL = "https://aio.example.com";
const JWT_SECRET = "test-secret-with-at-least-32-characters";

async function oauthToken(
  overrides: { audience?: string; scopes?: string[]; sub?: string } = {},
) {
  return signMcpAccessToken(
    {
      issuer: BASE_URL,
      subject: overrides.sub ?? "admin_user",
      audience: overrides.audience ?? `${BASE_URL}/api/admin/mcp`,
      scopes: (overrides.scopes ?? ["rankheld:admin"]) as never,
      clientId: "mcp_client",
      tokenId: "jti-1",
      expiresInSeconds: 60,
    },
    JWT_SECRET,
  );
}

// `server/utils/mcp/admin/session.ts` relies on Nitro's ambient auto-imports
// (`getHeader`, `setResponseStatus`, `readBody`, `setHeader`, `createError`)
// rather than importing them from h3, so they are stubbed as globals — the
// same pattern as server/api/mcp/__tests__/index-post.test.ts.
type FakeEvent = {
  method: string;
  headers: Record<string, string>;
  node: { req: unknown; res: unknown };
  status?: number;
  _handled?: boolean;
};

function makeEvent(
  method: string,
  headers: Record<string, string> = {},
): FakeEvent {
  return { method, headers, node: { req: {}, res: {} } };
}

const setHeaderCalls: Array<[string, string]> = [];

function stubH3(body: unknown = {}) {
  setHeaderCalls.length = 0;
  vi.stubGlobal(
    "getHeader",
    (event: FakeEvent, key: string) => event.headers[key.toLowerCase()],
  );
  vi.stubGlobal("setResponseStatus", (event: FakeEvent, status: number) => {
    event.status = status;
  });
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { betterAuthUrl: BASE_URL },
    betterAuthSecret: JWT_SECRET,
  }));
  vi.stubGlobal("setHeader", (_e: unknown, key: string, value: string) => {
    setHeaderCalls.push([key, value]);
  });
  vi.stubGlobal("createError", (input: unknown) => {
    const error = new Error("http error");
    Object.assign(error, input);
    return error;
  });
}

const ORIGINAL_TOKEN = process.env.ADMIN_MCP_TOKEN;

function fakeManager(overrides: Partial<McpSessionManager> = {}) {
  const manager = {
    lookupRecord: vi.fn().mockResolvedValue(null),
    close: vi.fn().mockResolvedValue(undefined),
    getOrCreateTransport: vi.fn().mockResolvedValue({
      transport: { handleRequest: vi.fn().mockResolvedValue(undefined) },
      sessionId: "new-session",
    }),
    ...overrides,
  };
  __setAdminMcpManagerForTests(manager as unknown as McpSessionManager);
  return manager;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ADMIN_MCP_TOKEN = "s3cret";
  findClientMock.mockResolvedValue({ clientId: "mcp_client", revokedAt: null });
  findActiveConsentMock.mockResolvedValue({ id: 1 });
  isActiveAdminUserMock.mockResolvedValue(true);
  stubH3();
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_TOKEN === undefined) delete process.env.ADMIN_MCP_TOKEN;
  else process.env.ADMIN_MCP_TOKEN = ORIGINAL_TOKEN;
});

describe("handleAdminMcpRequest auth", () => {
  it("rejects a request with no Authorization header before touching the session store", async () => {
    const manager = fakeManager();
    const event = makeEvent("POST");

    await expect(handleAdminMcpRequest(event as never)).rejects.toBeInstanceOf(
      AdminMcpAuthError,
    );
    expect(manager.lookupRecord).not.toHaveBeenCalled();
    expect(manager.getOrCreateTransport).not.toHaveBeenCalled();
  });

  it("rejects a wrong bearer token", async () => {
    fakeManager();
    const event = makeEvent("POST", { authorization: "Bearer wrong" });

    await expect(handleAdminMcpRequest(event as never)).rejects.toBeInstanceOf(
      AdminMcpAuthError,
    );
  });

  it("fails closed when ADMIN_MCP_TOKEN is unset, even for a well-formed bearer", async () => {
    delete process.env.ADMIN_MCP_TOKEN;
    fakeManager();
    const event = makeEvent("POST", { authorization: "Bearer anything" });

    await expect(handleAdminMcpRequest(event as never)).rejects.toThrow(
      /ADMIN_MCP_TOKEN/,
    );
  });
});

describe("handleAdminMcpRequest OAuth", () => {
  it("opens a session for an OAuth token issued to an admin user", async () => {
    const manager = fakeManager();
    const event = makeEvent("POST", {
      authorization: `Bearer ${await oauthToken()}`,
    });

    await handleAdminMcpRequest(event as never);

    expect(isActiveAdminUserMock).toHaveBeenCalledWith("admin_user");
    expect(manager.getOrCreateTransport).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        principal: {
          kind: "admin",
          subject: "oauth",
          userId: "admin_user",
          clientId: "mcp_client",
        },
      }),
    );
  });

  it("answers an unauthenticated request with a challenge pointing at the admin resource metadata", async () => {
    fakeManager();
    const event = makeEvent("POST");

    await expect(handleAdminMcpRequest(event as never)).rejects.toMatchObject({
      statusCode: 401,
      headers: {
        "WWW-Authenticate": expect.stringContaining(
          `resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/api/admin/mcp"`,
        ),
      },
    });
  });

  it("rejects a token minted for the user MCP (wrong audience)", async () => {
    const manager = fakeManager();
    const event = makeEvent("POST", {
      authorization: `Bearer ${await oauthToken({
        audience: `${BASE_URL}/api/mcp`,
      })}`,
    });

    await expect(handleAdminMcpRequest(event as never)).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(manager.getOrCreateTransport).not.toHaveBeenCalled();
  });

  it("rejects a token without the admin scope", async () => {
    fakeManager();
    const event = makeEvent("POST", {
      authorization: `Bearer ${await oauthToken({ scopes: ["offline_access"] })}`,
    });

    await expect(handleAdminMcpRequest(event as never)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("403s a valid token once the user is no longer an admin", async () => {
    isActiveAdminUserMock.mockResolvedValue(false);
    const manager = fakeManager();
    const event = makeEvent("POST", {
      authorization: `Bearer ${await oauthToken()}`,
    });

    await expect(handleAdminMcpRequest(event as never)).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(manager.getOrCreateTransport).not.toHaveBeenCalled();
  });

  it("rejects a token whose client was revoked", async () => {
    findClientMock.mockResolvedValue({
      clientId: "mcp_client",
      revokedAt: new Date(),
    });
    fakeManager();
    const event = makeEvent("POST", {
      authorization: `Bearer ${await oauthToken()}`,
    });

    await expect(handleAdminMcpRequest(event as never)).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("rejects a token once the consent was revoked", async () => {
    findActiveConsentMock.mockResolvedValue(null);
    fakeManager();
    const event = makeEvent("POST", {
      authorization: `Bearer ${await oauthToken()}`,
    });

    await expect(handleAdminMcpRequest(event as never)).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(findActiveConsentMock).toHaveBeenCalledWith(
      "mcp_client",
      "admin_user",
      `${BASE_URL}/api/admin/mcp`,
    );
  });

  it("403s when an OAuth caller names a session opened by another identity", async () => {
    const manager = fakeManager({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: { kind: "admin", subject: "admin" },
        ownerInstanceId: "i",
        createdAt: 0,
        lastSeenAt: 0,
      }),
    } as never);
    const event = makeEvent("POST", {
      authorization: `Bearer ${await oauthToken()}`,
      "mcp-session-id": "static-token-session",
    });

    await handleAdminMcpRequest(event as never);

    expect(event.status).toBe(403);
    expect(manager.getOrCreateTransport).not.toHaveBeenCalled();
  });

  it("does not consult the OAuth store when the static token matches", async () => {
    fakeManager();
    const event = makeEvent("POST", { authorization: "Bearer s3cret" });

    await handleAdminMcpRequest(event as never);

    expect(findClientMock).not.toHaveBeenCalled();
    expect(isActiveAdminUserMock).not.toHaveBeenCalled();
  });
});

describe("handleAdminMcpRequest session lifecycle", () => {
  it("initializes a new session on POST without a session id, with an admin principal", async () => {
    const manager = fakeManager();
    const event = makeEvent("POST", { authorization: "Bearer s3cret" });

    await handleAdminMcpRequest(event as never);

    expect(manager.getOrCreateTransport).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        principal: { kind: "admin", subject: "admin" },
      }),
    );
    expect(event._handled).toBe(true);
  });

  it("404s and evicts the local transport when the session record is gone", async () => {
    const manager = fakeManager({
      lookupRecord: vi.fn().mockResolvedValue(null),
    } as never);
    const event = makeEvent("POST", {
      authorization: "Bearer s3cret",
      "mcp-session-id": "stale",
    });

    await handleAdminMcpRequest(event as never);

    expect(event.status).toBe(404);
    expect(manager.close).toHaveBeenCalledWith("stale");
    expect(manager.getOrCreateTransport).not.toHaveBeenCalled();
  });

  it("403s when the named session belongs to a non-admin principal", async () => {
    const manager = fakeManager({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: { kind: "user", userId: "u1", clientId: "c1", scopes: [] },
        ownerInstanceId: "i",
        createdAt: 0,
        lastSeenAt: 0,
      }),
    } as never);
    const event = makeEvent("POST", {
      authorization: "Bearer s3cret",
      "mcp-session-id": "someone-elses",
    });

    await handleAdminMcpRequest(event as never);

    expect(event.status).toBe(403);
    expect(manager.getOrCreateTransport).not.toHaveBeenCalled();
  });

  it("400s a GET with no session id rather than provisioning one", async () => {
    const manager = fakeManager();
    const event = makeEvent("GET", { authorization: "Bearer s3cret" });

    await handleAdminMcpRequest(event as never);

    expect(event.status).toBe(400);
    expect(manager.getOrCreateTransport).not.toHaveBeenCalled();
  });

  it("closes the session and 204s on DELETE", async () => {
    const manager = fakeManager({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: { kind: "admin", subject: "admin" },
        ownerInstanceId: "i",
        createdAt: 0,
        lastSeenAt: 0,
      }),
    } as never);
    const event = makeEvent("DELETE", {
      authorization: "Bearer s3cret",
      "mcp-session-id": "live",
    });

    await handleAdminMcpRequest(event as never);

    expect(manager.close).toHaveBeenCalledWith("live");
    expect(event.status).toBe(204);
  });

  it("400s a DELETE with no session id", async () => {
    const manager = fakeManager();
    const event = makeEvent("DELETE", { authorization: "Bearer s3cret" });

    await handleAdminMcpRequest(event as never);

    expect(event.status).toBe(400);
    expect(manager.close).not.toHaveBeenCalled();
  });

  it("404s when the transport lives on another instance", async () => {
    fakeManager({
      lookupRecord: vi.fn().mockResolvedValue({
        principal: { kind: "admin", subject: "admin" },
        ownerInstanceId: "other",
        createdAt: 0,
        lastSeenAt: 0,
      }),
      getOrCreateTransport: vi
        .fn()
        .mockRejectedValue(new SessionNotFoundHere()),
    } as never);
    const event = makeEvent("POST", {
      authorization: "Bearer s3cret",
      "mcp-session-id": "elsewhere",
    });

    await handleAdminMcpRequest(event as never);

    expect(event.status).toBe(404);
  });
});

describe("respondToAdminMcpError", () => {
  it("maps an auth error to 401 and emits the WWW-Authenticate challenge", () => {
    const event = makeEvent("POST");
    const thrown = (() => {
      try {
        respondToAdminMcpError(event as never, new AdminMcpAuthError());
      } catch (error) {
        return error as { statusCode?: number };
      }
    })();

    expect(thrown?.statusCode).toBe(401);
    expect(setHeaderCalls).toContainEqual([
      "WWW-Authenticate",
      'Bearer realm="admin-mcp"',
    ]);
  });

  it("reports an unconfigured surface as 503 without echoing the env var name", () => {
    const event = makeEvent("POST");
    const thrown = (() => {
      try {
        respondToAdminMcpError(
          event as never,
          new Error("ADMIN_MCP_TOKEN not configured"),
        );
      } catch (error) {
        return error as { statusCode?: number; message?: string };
      }
    })();

    expect(thrown?.statusCode).toBe(503);
    expect(thrown?.message).not.toContain("ADMIN_MCP_TOKEN");
  });

  it("does not leak a ServiceError's internal message", () => {
    const event = makeEvent("POST");
    const internal = "internal: raw SQL detail the client must never see";
    const thrown = (() => {
      try {
        respondToAdminMcpError(event as never, new ServiceError(403, internal));
      } catch (error) {
        return error as { statusCode?: number; message?: string };
      }
    })();

    expect(thrown?.statusCode).toBe(403);
    expect(thrown?.message).not.toContain(internal);
  });

  it("degrades an unknown error to a generic 500", () => {
    const event = makeEvent("POST");
    const thrown = (() => {
      try {
        respondToAdminMcpError(
          event as never,
          new Error("ECONNREFUSED 10.0.0.4:5432"),
        );
      } catch (error) {
        return error as { statusCode?: number; message?: string };
      }
    })();

    expect(thrown?.statusCode).toBe(500);
    expect(thrown?.message).not.toContain("10.0.0.4");
  });
});
