import { beforeEach, describe, expect, it, vi } from "vitest";

// consent.post.ts relies on Nitro's ambient auto-imports (no explicit `h3`
// import), so — like keyword-target-page-endpoint.test.ts and
// page-detail-status-events.test.ts — the handler's globals are stubbed
// directly rather than via `vi.mock("h3")` (which only has an effect when
// the target module imports from the "h3" package itself). Static imports
// are hoisted above plain statements in ESM, so the stubs must be in place
// *before* the module is loaded — hence the dynamic `import()` below rather
// than a static top-level import. It also transitively imports
// `#server/utils/auth` and `#server/utils/mcp/oauth-store`, both of which
// have import-time side effects (Better Auth setup / real Postgres client)
// that require env vars unavailable in this unit test, so those modules are
// mocked too — mirroring server/api/account/mcp/__tests__/consents.test.ts.
const getSessionMock = vi.fn();
const findClientMock = vi.fn();
const createConsentMock = vi.fn();
const createAuthorizationCodeMock = vi.fn();

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: getSessionMock,
    },
  },
}));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: () => ({
    findClient: findClientMock,
    createConsent: createConsentMock,
    createAuthorizationCode: createAuthorizationCodeMock,
  }),
}));

vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
vi.stubGlobal("getHeader", vi.fn());
vi.stubGlobal("readBody", vi.fn());
vi.stubGlobal("setResponseStatus", vi.fn());
vi.stubGlobal("sendRedirect", vi.fn());
vi.stubGlobal("useRuntimeConfig", vi.fn());

const {
  originIsTrusted,
  chosenConsentScope,
  default: handler,
} = await import("#server/api/oauth/consent.post");

describe("chosenConsentScope", () => {
  const editable = [
    "rankheld:project:read",
    "rankheld:analysis:read",
    "rankheld:indexing:write",
  ];

  it("keeps what was requested when nothing was chosen", () => {
    expect(
      chosenConsentScope(undefined, "rankheld:project:read", editable),
    ).toBe("rankheld:project:read");
  });

  it("takes the chosen scopes, also ones that were not requested", () => {
    expect(
      chosenConsentScope(
        "rankheld:indexing:write rankheld:project:read",
        "rankheld:project:read",
        editable,
      ),
    ).toBe("rankheld:project:read rankheld:indexing:write");
  });

  it("keeps offline_access only when it was requested", () => {
    expect(
      chosenConsentScope(
        "rankheld:project:read",
        "rankheld:project:read offline_access",
        editable,
      ),
    ).toBe("rankheld:project:read offline_access");
    expect(
      chosenConsentScope(
        "rankheld:project:read",
        "rankheld:project:read",
        editable,
      ),
    ).toBe("rankheld:project:read");
  });

  it("rejects an empty choice, a duplicate and a scope the resource cannot carry", () => {
    const requested = "rankheld:project:read";
    expect(chosenConsentScope("", requested, editable)).toBeNull();
    expect(
      chosenConsentScope(
        "rankheld:project:read rankheld:project:read",
        requested,
        editable,
      ),
    ).toBeNull();
    expect(
      chosenConsentScope("rankheld:admin", requested, editable),
    ).toBeNull();
    expect(
      chosenConsentScope("offline_access", requested, editable),
    ).toBeNull();
  });
});

describe("originIsTrusted", () => {
  it("accepts a matching origin", () => {
    expect(
      originIsTrusted("https://aio.rankheld.de", "https://aio.rankheld.de"),
    ).toBe(true);
  });

  it("accepts a matching referer with a path", () => {
    expect(
      originIsTrusted(
        "https://aio.rankheld.de/oauth-consent?x=1",
        "https://aio.rankheld.de",
      ),
    ).toBe(true);
  });

  it("rejects a mismatched origin", () => {
    expect(originIsTrusted("https://evil.com", "https://aio.rankheld.de")).toBe(
      false,
    );
  });

  it("rejects a missing origin", () => {
    expect(originIsTrusted(undefined, "https://aio.rankheld.de")).toBe(false);
  });

  it("accepts 127.0.0.1 as the loopback equivalent of localhost", () => {
    expect(
      originIsTrusted("http://127.0.0.1:9999", "http://localhost:9999"),
    ).toBe(true);
  });

  it("accepts localhost as the loopback equivalent of 127.0.0.1", () => {
    expect(
      originIsTrusted("http://localhost:9999", "http://127.0.0.1:9999"),
    ).toBe(true);
  });

  it("rejects a genuinely different origin against a localhost expectation", () => {
    expect(originIsTrusted("https://evil.com", "http://localhost:9999")).toBe(
      false,
    );
  });

  it("rejects a genuinely different origin against a 127.0.0.1 expectation", () => {
    expect(originIsTrusted("https://evil.com", "http://127.0.0.1:9999")).toBe(
      false,
    );
  });
});

describe("POST /api/oauth/consent (approve/deny wiring)", () => {
  const expectedOrigin = "https://aio.rankheld.de";
  const resource = "https://aio.rankheld.de/api/mcp";
  const client = {
    clientId: "client_123",
    clientSecretHash: null,
    clientName: "Test Client",
    verifiedOrigin: null,
    redirectUris: ["https://client.example/callback"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope: "rankheld:project:read rankheld:annotation:write",
    tokenEndpointAuthMethod: "none",
    createdByUserId: null,
    revokedAt: null,
  };

  function stubEventGlobals(
    body: Record<string, unknown>,
    extraHeaders: Record<string, string> = {},
  ) {
    const sendRedirectMock = vi.fn();
    vi.stubGlobal(
      "getHeader",
      vi.fn((_event: unknown, key: string) => {
        if (key === "origin") return expectedOrigin;
        const lowerKey = key.toLowerCase();
        for (const [headerName, value] of Object.entries(extraHeaders)) {
          if (headerName.toLowerCase() === lowerKey) return value;
        }
        return undefined;
      }),
    );
    vi.stubGlobal("readBody", vi.fn().mockResolvedValue(body));
    vi.stubGlobal("setResponseStatus", vi.fn());
    vi.stubGlobal("sendRedirect", sendRedirectMock);
    vi.stubGlobal(
      "useRuntimeConfig",
      vi.fn(() => ({
        public: { betterAuthUrl: expectedOrigin },
        betterAuthSecret: "test-secret-with-at-least-32-characters",
      })),
    );
    return sendRedirectMock;
  }

  const fakeEvent = { headers: new Headers() } as never;

  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue({ user: { id: "user_1" } });
    findClientMock.mockResolvedValue(client);
    createConsentMock.mockResolvedValue({
      id: 7,
      clientId: client.clientId,
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
      createdAt: new Date(),
      revokedAt: null,
    });
    createAuthorizationCodeMock.mockResolvedValue({});
  });

  it("approve: creates a consent row, issues a code, and redirects with code (no error)", async () => {
    const sendRedirectMock = stubEventGlobals({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: "https://client.example/callback",
      code_challenge: "abc",
      code_challenge_method: "S256",
      scope: "rankheld:project:read",
      state: "xyz",
      decision: "approve",
    });

    await handler(fakeEvent);

    expect(createConsentMock).toHaveBeenCalledWith({
      clientId: client.clientId,
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
    });
    expect(createAuthorizationCodeMock).toHaveBeenCalledTimes(1);

    expect(sendRedirectMock).toHaveBeenCalledTimes(1);
    const redirectUrl = sendRedirectMock.mock.calls[0]?.[1] as string;
    expect(redirectUrl).toContain("code=");
    expect(redirectUrl).toContain("state=xyz");
    expect(redirectUrl).not.toContain("error=");
  });

  it("approve with a chosen scope records and issues exactly that scope", async () => {
    stubEventGlobals({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: "https://client.example/callback",
      code_challenge: "abc",
      code_challenge_method: "S256",
      scope: "rankheld:project:read rankheld:annotation:write",
      state: "xyz",
      decision: "approve",
      granted_scope: "rankheld:annotation:write rankheld:indexing:write",
    });

    await handler(fakeEvent);

    expect(createConsentMock).toHaveBeenCalledWith({
      clientId: client.clientId,
      userId: "user_1",
      resource,
      scope: "rankheld:annotation:write rankheld:indexing:write",
    });
    expect(createAuthorizationCodeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "rankheld:annotation:write rankheld:indexing:write",
      }),
    );
  });

  it("approve with an empty choice is refused and records nothing", async () => {
    const sendRedirectMock = stubEventGlobals({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: "https://client.example/callback",
      code_challenge: "abc",
      code_challenge_method: "S256",
      scope: "rankheld:project:read",
      decision: "approve",
      granted_scope: "",
    });

    await handler(fakeEvent);

    expect(createConsentMock).not.toHaveBeenCalled();
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it("deny: never writes a consent row and redirects with error=access_denied", async () => {
    const sendRedirectMock = stubEventGlobals({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: "https://client.example/callback",
      code_challenge: "abc",
      code_challenge_method: "S256",
      scope: "rankheld:project:read",
      state: "xyz",
      decision: "deny",
    });

    await handler(fakeEvent);

    expect(createConsentMock).not.toHaveBeenCalled();
    expect(createAuthorizationCodeMock).not.toHaveBeenCalled();

    expect(sendRedirectMock).toHaveBeenCalledTimes(1);
    const redirectUrl = sendRedirectMock.mock.calls[0]?.[1] as string;
    expect(redirectUrl).toContain("error=access_denied");
    expect(redirectUrl).toContain("state=xyz");
    expect(redirectUrl).not.toContain("code=");
  });

  it("missing decision is treated the same as deny", async () => {
    const sendRedirectMock = stubEventGlobals({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: "https://client.example/callback",
      code_challenge: "abc",
      code_challenge_method: "S256",
      scope: "rankheld:project:read",
    });

    await handler(fakeEvent);

    expect(createConsentMock).not.toHaveBeenCalled();
    const redirectUrl = sendRedirectMock.mock.calls[0]?.[1] as string;
    expect(redirectUrl).toContain("error=access_denied");
  });

  it("legacy form post (no fetch header) still 302s via sendRedirect on approve", async () => {
    const sendRedirectMock = stubEventGlobals({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: "https://client.example/callback",
      code_challenge: "abc",
      code_challenge_method: "S256",
      scope: "rankheld:project:read",
      state: "xyz",
      decision: "approve",
    });

    const result = await handler(fakeEvent);

    expect(sendRedirectMock).toHaveBeenCalledTimes(1);
    expect(result).toBe(undefined);
  });

  it("approve + X-Requested-With: fetch returns { redirect } JSON (200), not a 302", async () => {
    const sendRedirectMock = stubEventGlobals(
      {
        response_type: "code",
        client_id: client.clientId,
        redirect_uri: "https://client.example/callback",
        code_challenge: "abc",
        code_challenge_method: "S256",
        scope: "rankheld:project:read",
        state: "xyz",
        decision: "approve",
      },
      { "x-requested-with": "fetch" },
    );

    const result = (await handler(fakeEvent)) as { redirect: string };

    expect(createConsentMock).toHaveBeenCalledTimes(1);
    expect(createAuthorizationCodeMock).toHaveBeenCalledTimes(1);
    expect(sendRedirectMock).not.toHaveBeenCalled();
    expect(result).toEqual({ redirect: expect.any(String) });
    expect(result.redirect).toContain("code=");
    expect(result.redirect).toContain("state=xyz");
    expect(result.redirect).not.toContain("error=");
  });

  it("deny + X-Requested-With: fetch returns { redirect } JSON (200) with error=access_denied, not a 302", async () => {
    const sendRedirectMock = stubEventGlobals(
      {
        response_type: "code",
        client_id: client.clientId,
        redirect_uri: "https://client.example/callback",
        code_challenge: "abc",
        code_challenge_method: "S256",
        scope: "rankheld:project:read",
        state: "xyz",
        decision: "deny",
      },
      { "x-requested-with": "fetch" },
    );

    const result = (await handler(fakeEvent)) as { redirect: string };

    expect(createConsentMock).not.toHaveBeenCalled();
    expect(createAuthorizationCodeMock).not.toHaveBeenCalled();
    expect(sendRedirectMock).not.toHaveBeenCalled();
    expect(result).toEqual({ redirect: expect.any(String) });
    expect(result.redirect).toContain("error=access_denied");
    expect(result.redirect).toContain("state=xyz");
    expect(result.redirect).not.toContain("code=");
  });

  it("approve + Accept: application/json (no X-Requested-With) also returns { redirect } JSON, not a 302", async () => {
    const sendRedirectMock = stubEventGlobals(
      {
        response_type: "code",
        client_id: client.clientId,
        redirect_uri: "https://client.example/callback",
        code_challenge: "abc",
        code_challenge_method: "S256",
        scope: "rankheld:project:read",
        state: "xyz",
        decision: "approve",
      },
      { accept: "application/json, text/plain, */*" },
    );

    const result = (await handler(fakeEvent)) as { redirect: string };

    expect(sendRedirectMock).not.toHaveBeenCalled();
    expect(result).toEqual({ redirect: expect.any(String) });
    expect(result.redirect).toContain("code=");
  });
});

describe("POST /api/oauth/consent (admin MCP resource)", () => {
  const expectedOrigin = "https://aio.rankheld.de";
  const adminResource = "https://aio.rankheld.de/api/admin/mcp";
  const adminClient = {
    clientId: "client_admin",
    clientSecretHash: null,
    clientName: "Claude",
    verifiedOrigin: "Claude",
    redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope: "rankheld:project:read rankheld:admin offline_access",
    tokenEndpointAuthMethod: "none",
    createdByUserId: null,
    revokedAt: null,
  };
  const body = {
    response_type: "code",
    client_id: adminClient.clientId,
    redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    code_challenge: "abc",
    code_challenge_method: "S256",
    scope: "rankheld:admin offline_access",
    resource: adminResource,
    state: "xyz",
    decision: "approve",
  };
  const fakeEvent = { headers: new Headers() } as never;

  function stubGlobals() {
    vi.stubGlobal(
      "getHeader",
      vi.fn((_event: unknown, key: string) =>
        key === "origin"
          ? expectedOrigin
          : key.toLowerCase() === "accept"
            ? "application/json"
            : undefined,
      ),
    );
    vi.stubGlobal("readBody", vi.fn().mockResolvedValue(body));
    vi.stubGlobal("setResponseStatus", vi.fn());
    vi.stubGlobal("sendRedirect", vi.fn());
    vi.stubGlobal(
      "useRuntimeConfig",
      vi.fn(() => ({
        public: { betterAuthUrl: expectedOrigin },
        betterAuthSecret: "test-secret-with-at-least-32-characters",
      })),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    stubGlobals();
    findClientMock.mockResolvedValue(adminClient);
    createConsentMock.mockResolvedValue({ id: 9 });
    createAuthorizationCodeMock.mockResolvedValue({});
  });

  it("refuses a non-admin: no consent row, no code, redirects with access_denied", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user_1", role: "user" } });

    const result = (await handler(fakeEvent)) as { redirect: string };

    expect(createConsentMock).not.toHaveBeenCalled();
    expect(createAuthorizationCodeMock).not.toHaveBeenCalled();
    expect(result.redirect).toContain("error=access_denied");
    expect(result.redirect).toContain("state=xyz");
    expect(result.redirect).not.toContain("code=");
  });

  it("lets an admin approve: consent + code bound to the admin resource", async () => {
    getSessionMock.mockResolvedValue({
      user: { id: "admin_1", role: "admin" },
    });

    const result = (await handler(fakeEvent)) as { redirect: string };

    expect(createConsentMock).toHaveBeenCalledWith({
      clientId: adminClient.clientId,
      userId: "admin_1",
      resource: adminResource,
      scope: "rankheld:admin offline_access",
    });
    expect(createAuthorizationCodeMock).toHaveBeenCalledWith(
      expect.objectContaining({ resource: adminResource, userId: "admin_1" }),
    );
    expect(result.redirect).toContain("code=");
    expect(result.redirect).not.toContain("error=");
  });
});
