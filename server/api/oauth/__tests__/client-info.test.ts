import { beforeEach, describe, expect, it, vi } from "vitest";

// client-info.get.ts relies on Nitro's ambient auto-imports
// (`defineEventHandler`, `getQuery`, `createError` — no explicit `h3`
// import), so — like consents.test.ts and worker-task-events.test.ts — the
// handler's globals are stubbed directly rather than via `vi.mock("h3")`
// (which only has an effect when the target module imports from the "h3"
// package itself). Static imports are hoisted above plain statements in
// ESM, so the stubs must be in place *before* the module is loaded — hence
// the dynamic `import()` per test below rather than a static top-level
// import. It also transitively imports `#server/utils/auth` and
// `#server/utils/mcp/oauth-store`, both of which have import-time side
// effects (Better Auth setup / real Postgres client) that require env vars
// unavailable in this unit test, so those modules are mocked too.
const getSessionMock = vi.fn();
const findClientMock = vi.fn();

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: getSessionMock,
    },
  },
}));

vi.mock("#server/utils/mcp/oauth-runtime", () => ({
  getMcpTokenIssuerOptions: () => ({
    issuer: "https://rankheld.example.com",
    audience: "https://rankheld.example.com/api/mcp",
    secret: "test-secret-with-at-least-32-characters",
  }),
}));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: () => ({
    findClient: findClientMock,
  }),
}));

async function loadHandler(query: Record<string, unknown> = {}) {
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("getQuery", () => query);
  vi.stubGlobal("useRuntimeConfig", () => ({}));
  vi.stubGlobal("createError", (input: unknown) => {
    const error = new Error("http error");
    Object.assign(error, input);
    return error;
  });

  const endpoint = await import("../client-info.get");
  return endpoint.default;
}

describe("GET /api/oauth/client-info", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("throws 401 when there is no session", async () => {
    getSessionMock.mockResolvedValue(null);
    const handler = await loadHandler({ client_id: "client_123" });

    await expect(
      handler({ headers: new Headers() } as never),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(findClientMock).not.toHaveBeenCalled();
  });

  it("throws 400 when client_id is missing", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user_1" } });
    const handler = await loadHandler({});

    await expect(
      handler({ headers: new Headers() } as never),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(findClientMock).not.toHaveBeenCalled();
  });

  it("throws 404 when the client is not found", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user_1" } });
    findClientMock.mockResolvedValue(null);
    const handler = await loadHandler({ client_id: "client_missing" });

    await expect(
      handler({ headers: new Headers() } as never),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("throws 404 when the client is revoked", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user_1" } });
    findClientMock.mockResolvedValue({
      clientId: "client_revoked",
      clientName: "Revoked App",
      verifiedOrigin: "https://revoked.example",
      revokedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const handler = await loadHandler({ client_id: "client_revoked" });

    await expect(
      handler({ headers: new Headers() } as never),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("returns clientName and verifiedOrigin for a valid client", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user_1" } });
    findClientMock.mockResolvedValue({
      clientId: "client_123",
      clientName: "Claude",
      verifiedOrigin: "https://claude.ai",
      redirectUris: [
        "https://claude.ai/api/mcp/auth_callback",
        "https://claude.ai/other",
      ],
      revokedAt: null,
    });
    const handler = await loadHandler({ client_id: "client_123" });

    const result = await handler({ headers: new Headers() } as never);

    expect(findClientMock).toHaveBeenCalledWith("client_123");
    expect(result).toEqual({
      editableScopes: [],
      clientName: "Claude",
      verifiedOrigin: "https://claude.ai",
      redirectHosts: ["claude.ai"],
    });
  });

  it("offers every user scope of the resource, not only the ones the client registered", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user_1" } });
    findClientMock.mockResolvedValue({
      clientId: "client_123",
      clientName: "Claude",
      verifiedOrigin: null,
      scope: "rankheld:project:read",
      redirectUris: [],
      revokedAt: null,
    });
    const handler = await loadHandler({
      client_id: "client_123",
      resource: "https://rankheld.example.com/api/mcp",
    });

    const result = (await handler({ headers: new Headers() } as never)) as {
      editableScopes: string[];
    };

    expect(result.editableScopes).toContain("rankheld:indexing:write");
    expect(result.editableScopes).toContain("rankheld:analytics:read");
    expect(result.editableScopes).not.toContain("offline_access");
    expect(result.editableScopes).not.toContain("rankheld:admin");
  });
});
