import { createHash } from "node:crypto";
import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { authenticateAdminMcpRequest } from "#server/utils/mcp/admin/auth";
import { requireMcpBearerAuth } from "#server/utils/mcp/auth";
import {
  exchangeAuthorizationCode,
  issueAuthorizationCode,
  refreshMcpAccessToken,
  type ConsentRecord,
  type McpAuthorizationCodeRecord,
  type McpOAuthClientRecord,
  type McpOAuthStore,
  type McpRefreshTokenRecord,
  type McpTokenIssuerOptions,
} from "#server/utils/mcp/oauth";

import { hashToken } from "#server/utils/mcp/crypto";
import { MCP_API_KEY_PREFIX } from "~~/shared/utils/mcp-api-keys";
import { auth } from "#server/utils/auth";

const ORIGIN = "http://localhost:9999";
const ISSUER = "https://rankheld.example.com";
const USER_RESOURCE = "https://rankheld.example.com/api/mcp";
const ADMIN_RESOURCE = "https://rankheld.example.com/api/admin/mcp";
const JWT_SECRET = "test-jwt-secret-with-at-least-32-characters";

const TOKEN_OPTIONS: McpTokenIssuerOptions = {
  issuer: ISSUER,
  audience: USER_RESOURCE,
  adminAudience: ADMIN_RESOURCE,
  secret: JWT_SECRET,
};

const ADMIN_TOKEN_OPTIONS: McpTokenIssuerOptions = {
  issuer: ISSUER,
  audience: ADMIN_RESOURCE,
  secret: JWT_SECRET,
};

type FakeApiKey = {
  cuid: string;
  userId: string;
  keyHash: string;
  revokedAt: Date | null;
};

const state = vi.hoisted(() => ({
  db: {
    user: [] as Record<string, unknown>[],
    session: [] as Record<string, unknown>[],
    account: [] as Record<string, unknown>[],
    verification: [] as Record<string, unknown>[],
  },
  clients: new Map<string, McpOAuthClientRecord>(),
  codes: new Map<string, McpAuthorizationCodeRecord>(),
  refreshTokens: new Map<string, McpRefreshTokenRecord>(),
  consents: new Map<number, ConsentRecord>(),
  apiKeys: new Map<string, FakeApiKey>(),
  nextConsentId: 1,
  failRevocation: false,
  lastResetToken: null as string | null,
  logCalls: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => state.logCalls,
}));

vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: async () => ({
    isReady: () => true,
    consumeFixedWindow: async () => ({
      allowed: true,
      remaining: 9,
      retryAfter: 900,
    }),
    releaseFixedWindow: async () => {},
    reset: async () => {},
  }),
}));

vi.mock("#server/repositories/transaction.repo", () => ({
  inTransaction: async <T>(fn: () => Promise<T>) => fn(),
}));

vi.mock("#server/repositories/mcp-oauth.repo", () => ({
  revokeAllForUser: async (userId: string, revokedAt: Date) => {
    if (state.failRevocation) {
      throw new Error("database unavailable during oauth revocation");
    }
    for (const consent of state.consents.values()) {
      if (consent.userId === userId && !consent.revokedAt) {
        consent.revokedAt = revokedAt;
      }
    }
    for (const token of state.refreshTokens.values()) {
      if (token.userId === userId && !token.revokedAt) {
        token.revokedAt = revokedAt;
      }
    }
    for (const code of state.codes.values()) {
      if (code.userId === userId && !code.usedAt) {
        code.usedAt = revokedAt;
      }
    }
  },
}));

vi.mock("#server/repositories/mcp-api-key.repo", () => ({
  revokeAllForUser: async (userId: string, now: Date) => {
    if (state.failRevocation) {
      throw new Error("database unavailable during api-key revocation");
    }
    for (const key of state.apiKeys.values()) {
      if (key.userId === userId && !key.revokedAt) {
        key.revokedAt = now;
      }
    }
  },
}));

vi.mock("#server/services/auth/bootstrap", () => ({
  authDatabase: () => memoryAdapter(state.db),
  afterSignUpCommit: async (work: () => Promise<void>) => {
    await work();
  },
  promoteFirstUserToAdmin: async () => {},
  assertUserNotBanned: async () => {},
}));

vi.mock("#server/services/auth/registration", () => ({
  admitRegistration: vi.fn(async () => ({ kind: "open" })),
  completeRegistration: vi.fn(),
  isInvitationRequired: vi.fn(async () => false),
  RegistrationRefusedError: class extends Error {},
  releaseAdmission: vi.fn(),
}));

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async (args: { props?: { link?: string } }) => {
    const link = args.props?.link ?? "";
    const match = link.match(/\/reset-password\/([^?]+)/);
    if (match) state.lastResetToken = match[1]!;
  }),
}));

function createTestOAuthStore(): McpOAuthStore {
  return {
    async createClient(input) {
      state.clients.set(input.clientId, { ...input });
      return { ...input };
    },
    async findClient(clientId) {
      const c = state.clients.get(clientId);
      return c ? { ...c } : null;
    },
    async createAuthorizationCode(input) {
      state.codes.set(input.codeHash, { ...input });
      return { ...input };
    },
    async findAuthorizationCodeByHash(codeHash) {
      const c = state.codes.get(codeHash);
      return c ? { ...c } : null;
    },
    async markAuthorizationCodeUsed(codeHash, usedAt) {
      const c = state.codes.get(codeHash);
      if (!c || c.usedAt || c.expiresAt.getTime() <= usedAt.getTime()) {
        return false;
      }
      c.usedAt = usedAt;
      return true;
    },
    async createRefreshToken(input) {
      state.refreshTokens.set(input.tokenHash, { ...input });
      return { ...input };
    },
    async findRefreshTokenByHash(tokenHash) {
      const t = state.refreshTokens.get(tokenHash);
      return t ? { ...t } : null;
    },
    async rotateRefreshToken(tokenHash, rotatedAt, nextToken) {
      const t = state.refreshTokens.get(tokenHash);
      if (
        !t ||
        t.rotatedAt ||
        t.revokedAt ||
        t.expiresAt.getTime() <= rotatedAt.getTime()
      ) {
        return false;
      }
      t.rotatedAt = rotatedAt;
      state.refreshTokens.set(nextToken.tokenHash, { ...nextToken });
      return true;
    },
    async revokeRefreshTokenFamily(familyId, revokedAt) {
      for (const t of state.refreshTokens.values()) {
        if (t.familyId === familyId) t.revokedAt = revokedAt;
      }
    },
    async revokeRefreshToken(tokenHash, revokedAt) {
      const t = state.refreshTokens.get(tokenHash);
      if (t) t.revokedAt = revokedAt;
    },
    async findActiveConsent(clientId, userId, resource) {
      for (const c of state.consents.values()) {
        if (
          c.clientId === clientId &&
          c.userId === userId &&
          c.resource === resource &&
          !c.revokedAt
        ) {
          return { ...c };
        }
      }
      return null;
    },
    async createConsent(input) {
      const record: ConsentRecord = {
        id: state.nextConsentId++,
        clientId: input.clientId,
        userId: input.userId,
        resource: input.resource,
        scope: input.scope,
        createdAt: new Date(),
        revokedAt: null,
      };
      state.consents.set(record.id, record);
      return { ...record };
    },
    async revokeConsentAndTokens(clientId, userId) {
      const now = new Date();
      for (const c of state.consents.values()) {
        if (c.clientId === clientId && c.userId === userId && !c.revokedAt) {
          c.revokedAt = now;
        }
      }
    },
    async updateConsentScope() {
      return null;
    },
    async listActiveConsentsForUser() {
      return [];
    },
  };
}

function pkceChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

function extractCookie(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

async function signUpAndVerify(email: string, password: string) {
  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ name: email, email, password }),
    }),
  );
  expect(res.status).toBe(200);
  const user = state.db.user.find((u) => u.email === email)!;
  user.emailVerified = true;
  return { userId: String(user.id), cookie: extractCookie(res) };
}

async function signInSession(email: string, password: string) {
  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ email, password }),
    }),
  );
  expect(res.status).toBe(200);
  return extractCookie(res);
}

async function hasActiveSession(cookie: string): Promise<boolean> {
  const session = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  return Boolean(session?.session);
}

async function provisionMcpCredentials(store: McpOAuthStore, userId: string) {
  const clientId = `client_${userId}`;
  const redirectUri = "http://localhost:5555/callback";
  await store.createClient({
    clientId,
    clientSecretHash: null,
    clientName: `Client ${userId}`,
    verifiedOrigin: null,
    redirectUris: [redirectUri],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope: "rankheld:project:read rankheld:admin offline_access",
    tokenEndpointAuthMethod: "none",
    createdByUserId: null,
  });

  // 1) User MCP consent + issued access token + refresh token
  const userConsent = await store.createConsent({
    clientId,
    userId,
    resource: USER_RESOURCE,
    scope: "rankheld:project:read offline_access",
  });
  const verifier1 = `verifier-user-${userId}-${"a".repeat(32)}`;
  const code1 = await issueAuthorizationCode(
    {
      userId,
      clientId,
      redirectUri,
      codeChallenge: pkceChallenge(verifier1),
      codeChallengeMethod: "S256",
      resource: USER_RESOURCE,
      scope: "rankheld:project:read offline_access",
      consentId: userConsent.id,
    },
    store,
  );
  const userTokens = await exchangeAuthorizationCode(
    {
      code: code1,
      clientId,
      redirectUri,
      codeVerifier: verifier1,
      resource: USER_RESOURCE,
    },
    store,
    TOKEN_OPTIONS,
  );

  // 2) Admin MCP consent + issued admin access token
  const adminConsent = await store.createConsent({
    clientId,
    userId,
    resource: ADMIN_RESOURCE,
    scope: "rankheld:admin offline_access",
  });
  const verifierAdmin = `verifier-admin-${userId}-${"c".repeat(32)}`;
  const adminCode = await issueAuthorizationCode(
    {
      userId,
      clientId,
      redirectUri,
      codeChallenge: pkceChallenge(verifierAdmin),
      codeChallengeMethod: "S256",
      resource: ADMIN_RESOURCE,
      scope: "rankheld:admin offline_access",
      consentId: adminConsent.id,
    },
    store,
  );
  const adminTokens = await exchangeAuthorizationCode(
    {
      code: adminCode,
      clientId,
      redirectUri,
      codeVerifier: verifierAdmin,
      resource: ADMIN_RESOURCE,
    },
    store,
    TOKEN_OPTIONS,
  );

  // 3) Open (unredeemed) authorization code
  const openVerifier = `verifier-open-${userId}-${"b".repeat(32)}`;
  const openCode = await issueAuthorizationCode(
    {
      userId,
      clientId,
      redirectUri,
      codeChallenge: pkceChallenge(openVerifier),
      codeChallengeMethod: "S256",
      resource: USER_RESOURCE,
      scope: "rankheld:project:read offline_access",
      consentId: userConsent.id,
    },
    store,
  );

  // 4) MCP API key
  const rawApiKey = `${MCP_API_KEY_PREFIX}${userId
    .replace(/[^a-zA-Z0-9]/g, "x")
    .padEnd(43, "k")
    .slice(0, 43)}`;
  const keyHash = hashToken(rawApiKey);
  state.apiKeys.set(keyHash, {
    cuid: `key_${userId}`,
    userId,
    keyHash,
    revokedAt: null,
  });

  return {
    clientId,
    redirectUri,
    accessToken: userTokens.access_token,
    refreshToken: userTokens.refresh_token!,
    adminAccessToken: adminTokens.access_token,
    openCode,
    openVerifier,
    apiKey: rawApiKey,
  };
}

async function authenticateTestApiKey(presented: string) {
  const row = state.apiKeys.get(hashToken(presented));
  if (!row || row.revokedAt) return null;
  return {
    keyId: row.cuid,
    userId: row.userId,
    clientId: `api-key:${row.cuid}`,
    scopes: ["rankheld:project:read"] as const,
    projectCuids: null,
  };
}

describe("password change & reset credential revocation", () => {
  let store: McpOAuthStore;

  beforeEach(() => {
    for (const rows of Object.values(state.db)) rows.length = 0;
    state.clients.clear();
    state.codes.clear();
    state.refreshTokens.clear();
    state.consents.clear();
    state.apiKeys.clear();
    state.nextConsentId = 1;
    state.failRevocation = false;
    state.lastResetToken = null;
    state.logCalls.error.mockReset();
    store = createTestOAuthStore();
  });

  it("revokes MCP OAuth (access, refresh, consents, open codes), API keys and other web sessions on /change-password even with revokeOtherSessions=false, leaving other users untouched", async () => {
    const alice = await signUpAndVerify(
      "alice@example.com",
      "old-password-123",
    );
    const aliceOtherCookie = await signInSession(
      "alice@example.com",
      "old-password-123",
    );
    const bob = await signUpAndVerify("bob@example.com", "bob-password-123");

    const aliceCreds = await provisionMcpCredentials(store, alice.userId);
    const bobCreds = await provisionMcpCredentials(store, bob.userId);

    // Sanity: everything works before password change.
    await expect(
      requireMcpBearerAuth(
        `Bearer ${aliceCreds.accessToken}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).resolves.toMatchObject({ userId: alice.userId });
    await expect(
      requireMcpBearerAuth(
        `Bearer ${aliceCreds.apiKey}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).resolves.toMatchObject({ userId: alice.userId });

    // Client explicitly passes revokeOtherSessions: false — server must still end other sessions.
    const changeRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/change-password`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          cookie: alice.cookie,
        },
        body: JSON.stringify({
          currentPassword: "old-password-123",
          newPassword: "new-password-456",
          revokeOtherSessions: false,
        }),
      }),
    );
    expect(changeRes.status).toBe(200);
    const rotatedCurrentCookie = extractCookie(changeRes);

    // Current session rotated and still active; other session is dead.
    expect(await hasActiveSession(rotatedCurrentCookie)).toBe(true);
    expect(await hasActiveSession(aliceOtherCookie)).toBe(false);

    // Alice's already-issued user MCP access token is immediately rejected.
    await expect(
      requireMcpBearerAuth(
        `Bearer ${aliceCreds.accessToken}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });

    // Alice's already-issued admin MCP access token is immediately rejected.
    await expect(
      authenticateAdminMcpRequest(`Bearer ${aliceCreds.adminAccessToken}`, {
        store,
        tokenOptions: ADMIN_TOKEN_OPTIONS,
        metadataUrl: `${ISSUER}/.well-known/oauth-protected-resource/api/admin/mcp`,
        isActiveAdminUser: async () => true,
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    // Alice's refresh token is rejected.
    await expect(
      refreshMcpAccessToken(
        {
          refreshToken: aliceCreds.refreshToken,
          clientId: aliceCreds.clientId,
          resource: USER_RESOURCE,
        },
        store,
        TOKEN_OPTIONS,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Alice's open authorization code is rejected.
    await expect(
      exchangeAuthorizationCode(
        {
          code: aliceCreds.openCode,
          clientId: aliceCreds.clientId,
          redirectUri: aliceCreds.redirectUri,
          codeVerifier: aliceCreds.openVerifier,
          resource: USER_RESOURCE,
        },
        store,
        TOKEN_OPTIONS,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Alice's API key is rejected.
    await expect(
      requireMcpBearerAuth(
        `Bearer ${aliceCreds.apiKey}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });

    // Bob's session, MCP access token, refresh token, open code, and API key stay valid.
    expect(await hasActiveSession(bob.cookie)).toBe(true);
    await expect(
      requireMcpBearerAuth(
        `Bearer ${bobCreds.accessToken}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).resolves.toMatchObject({ userId: bob.userId });
    await expect(
      requireMcpBearerAuth(
        `Bearer ${bobCreds.apiKey}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).resolves.toMatchObject({ userId: bob.userId });
    await expect(
      refreshMcpAccessToken(
        {
          refreshToken: bobCreds.refreshToken,
          clientId: bobCreds.clientId,
          resource: USER_RESOURCE,
        },
        store,
        TOKEN_OPTIONS,
      ),
    ).resolves.toHaveProperty("access_token");
    await expect(
      exchangeAuthorizationCode(
        {
          code: bobCreds.openCode,
          clientId: bobCreds.clientId,
          redirectUri: bobCreds.redirectUri,
          codeVerifier: bobCreds.openVerifier,
          resource: USER_RESOURCE,
        },
        store,
        TOKEN_OPTIONS,
      ),
    ).resolves.toHaveProperty("access_token");
  });

  it("revokes MCP OAuth (access, refresh, consents, open codes), API keys and all web sessions on /reset-password, leaving other users untouched", async () => {
    const alice = await signUpAndVerify(
      "alice@example.com",
      "old-password-123",
    );
    const bob = await signUpAndVerify("bob@example.com", "bob-password-123");

    const aliceCreds = await provisionMcpCredentials(store, alice.userId);
    const bobCreds = await provisionMcpCredentials(store, bob.userId);

    const reqRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/request-password-reset`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          email: "alice@example.com",
          redirectTo: `${ORIGIN}/reset-password`,
        }),
      }),
    );
    expect(reqRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(state.lastResetToken).toBeTruthy();

    const resetRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/reset-password`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          token: state.lastResetToken,
          newPassword: "reset-password-789",
        }),
      }),
    );
    expect(resetRes.status).toBe(200);

    // Alice's web session, MCP access token, admin token, refresh token, open code, and API key are all rejected.
    expect(await hasActiveSession(alice.cookie)).toBe(false);
    await expect(
      requireMcpBearerAuth(
        `Bearer ${aliceCreds.accessToken}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      authenticateAdminMcpRequest(`Bearer ${aliceCreds.adminAccessToken}`, {
        store,
        tokenOptions: ADMIN_TOKEN_OPTIONS,
        metadataUrl: `${ISSUER}/.well-known/oauth-protected-resource/api/admin/mcp`,
        isActiveAdminUser: async () => true,
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      refreshMcpAccessToken(
        {
          refreshToken: aliceCreds.refreshToken,
          clientId: aliceCreds.clientId,
          resource: USER_RESOURCE,
        },
        store,
        TOKEN_OPTIONS,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      exchangeAuthorizationCode(
        {
          code: aliceCreds.openCode,
          clientId: aliceCreds.clientId,
          redirectUri: aliceCreds.redirectUri,
          codeVerifier: aliceCreds.openVerifier,
          resource: USER_RESOURCE,
        },
        store,
        TOKEN_OPTIONS,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      requireMcpBearerAuth(
        `Bearer ${aliceCreds.apiKey}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });

    // Bob remains completely untouched.
    expect(await hasActiveSession(bob.cookie)).toBe(true);
    await expect(
      requireMcpBearerAuth(
        `Bearer ${bobCreds.accessToken}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).resolves.toMatchObject({ userId: bob.userId });
    await expect(
      requireMcpBearerAuth(
        `Bearer ${bobCreds.apiKey}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).resolves.toMatchObject({ userId: bob.userId });
  });

  it("does not silently return 200 when credential revocation fails on /change-password or /reset-password", async () => {
    const alice = await signUpAndVerify(
      "alice@example.com",
      "old-password-123",
    );
    await provisionMcpCredentials(store, alice.userId);
    state.failRevocation = true;

    const changeRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/change-password`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          cookie: alice.cookie,
        },
        body: JSON.stringify({
          currentPassword: "old-password-123",
          newPassword: "new-password-456",
          revokeOtherSessions: true,
        }),
      }),
    );
    expect(changeRes.status).toBe(500);

    const reqRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/request-password-reset`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          email: "alice@example.com",
          redirectTo: `${ORIGIN}/reset-password`,
        }),
      }),
    );
    expect(reqRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));

    const resetRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/reset-password`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          token: state.lastResetToken,
          newPassword: "reset-password-789",
        }),
      }),
    );
    expect(resetRes.status).toBe(500);

    // Neither flow committed the new password.
    state.failRevocation = false;
    await signInSession("alice@example.com", "old-password-123");
  });

  it("revokes credentials when a reset sets the first password of an account", async () => {
    const alice = await signUpAndVerify(
      "alice@example.com",
      "old-password-123",
    );
    const creds = await provisionMcpCredentials(store, alice.userId);
    state.db.account.length = 0;

    await auth.handler(
      new Request(`${ORIGIN}/api/auth/request-password-reset`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({ email: "alice@example.com" }),
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
    const resetRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/reset-password`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          token: state.lastResetToken,
          newPassword: "reset-password-789",
        }),
      }),
    );
    expect(resetRes.status).toBe(200);
    await expect(
      requireMcpBearerAuth(
        `Bearer ${creds.apiKey}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("does not revoke credentials or sessions when /change-password fails due to a wrong current password", async () => {
    const alice = await signUpAndVerify(
      "alice@example.com",
      "old-password-123",
    );
    const otherSession = await signInSession(
      "alice@example.com",
      "old-password-123",
    );
    const creds = await provisionMcpCredentials(store, alice.userId);

    const wrongRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/change-password`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          cookie: alice.cookie,
        },
        body: JSON.stringify({
          currentPassword: "wrong-current-password",
          newPassword: "new-password-456",
          revokeOtherSessions: true,
        }),
      }),
    );
    expect(wrongRes.status).toBe(400);

    expect(await hasActiveSession(otherSession)).toBe(true);
    await expect(
      requireMcpBearerAuth(
        `Bearer ${creds.accessToken}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).resolves.toMatchObject({ userId: alice.userId });
    await expect(
      requireMcpBearerAuth(
        `Bearer ${creds.apiKey}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).resolves.toMatchObject({ userId: alice.userId });
  });

  it("keeps an old access token rejected even if the user re-consents to the same client afterwards", async () => {
    const alice = await signUpAndVerify(
      "alice@example.com",
      "old-password-123",
    );
    const creds = await provisionMcpCredentials(store, alice.userId);

    const changeRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/change-password`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          cookie: alice.cookie,
        },
        body: JSON.stringify({
          currentPassword: "old-password-123",
          newPassword: "new-password-456",
          revokeOtherSessions: false,
        }),
      }),
    );
    expect(changeRes.status).toBe(200);

    // User re-authorizes the same client 2 seconds later.
    const reconsent = await store.createConsent({
      clientId: creds.clientId,
      userId: alice.userId,
      resource: USER_RESOURCE,
      scope: "rankheld:project:read offline_access",
    });
    state.consents.get(reconsent.id)!.createdAt = new Date(Date.now() + 2000);

    await expect(
      requireMcpBearerAuth(
        `Bearer ${creds.accessToken}`,
        store,
        TOKEN_OPTIONS,
        `${ISSUER}/.well-known/oauth-protected-resource`,
        async () => true,
        authenticateTestApiKey,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
  });
});
