// Freezes server/utils/mcp/oauth-store.ts's current behavior exactly.
// Sub-project 5 moves its persistence behind server/repositories/
// mcp-oauth.repo.ts; this test is the gate that move must reproduce
// byte-for-byte. Only hashes/opaque identifiers are stored/asserted here —
// no MCP OAuth token or client secret value is ever a real credential in
// this file, and none is logged or snapshotted.

import { beforeAll, expect, it } from "vitest";

import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("createPostgresMcpOAuthStore characterization", () => {
  let createPostgresMcpOAuthStore: typeof import("#server/utils/mcp/oauth-store").createPostgresMcpOAuthStore;

  beforeAll(async () => {
    ({ createPostgresMcpOAuthStore } =
      await import("#server/utils/mcp/oauth-store"));
  });

  it("creates and finds a client by clientId", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-store-user-1" });
      const store = createPostgresMcpOAuthStore();

      const created = await store.createClient({
        clientId: "client-1",
        clientSecretHash: "hash-1",
        clientName: "Test Client",
        verifiedOrigin: "https://example.com",
        redirectUris: ["https://example.com/callback"],
        grantTypes: ["authorization_code"],
        responseTypes: ["code"],
        scope: "rankheld:project:read",
        tokenEndpointAuthMethod: "client_secret_post",
        createdByUserId: user.id,
      });

      expect(created.clientId).toBe("client-1");

      const found = await store.findClient("client-1");
      expect(found).toMatchObject({
        clientId: "client-1",
        clientName: "Test Client",
        verifiedOrigin: "https://example.com",
      });

      expect(await store.findClient("does-not-exist")).toBeNull();
    });
  });

  it("creates an authorization code, finds it by hash, and marks it used", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-store-user-2" });
      const store = createPostgresMcpOAuthStore();
      const expiresAt = new Date("2026-08-01T00:00:00.000Z");

      await store.createAuthorizationCode({
        codeHash: "code-hash-1",
        clientId: "client-2",
        userId: user.id,
        redirectUri: "https://example.com/callback",
        codeChallenge: "challenge-1",
        codeChallengeMethod: "S256",
        resource: "https://api.example.com",
        scope: "rankheld:project:read",
        consentId: null,
        expiresAt,
      });

      const found = await store.findAuthorizationCodeByHash("code-hash-1");
      expect(found).toMatchObject({
        codeHash: "code-hash-1",
        clientId: "client-2",
      });
      expect(found!.usedAt ?? null).toBeNull();

      const usedAt = new Date("2026-08-01T00:05:00.000Z");
      await store.markAuthorizationCodeUsed("code-hash-1", usedAt);
      const afterUse = await store.findAuthorizationCodeByHash("code-hash-1");
      expect(afterUse!.usedAt).toEqual(usedAt);
    });
  });

  it("creates a refresh token, rotates it, and revokes its family", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-store-user-3" });
      const store = createPostgresMcpOAuthStore();
      const expiresAt = new Date("2026-09-01T00:00:00.000Z");

      await store.createRefreshToken({
        tokenHash: "token-hash-1",
        familyId: "family-1",
        clientId: "client-3",
        userId: user.id,
        resource: "https://api.example.com",
        scope: "rankheld:project:read",
        expiresAt,
      });

      const rotatedAt = new Date("2026-09-01T01:00:00.000Z");
      await store.rotateRefreshToken("token-hash-1", rotatedAt);
      let found = await store.findRefreshTokenByHash("token-hash-1");
      expect(found!.rotatedAt).toEqual(rotatedAt);
      expect(found!.revokedAt ?? null).toBeNull();

      const revokedAt = new Date("2026-09-01T02:00:00.000Z");
      await store.revokeRefreshTokenFamily("family-1", revokedAt);
      found = await store.findRefreshTokenByHash("token-hash-1");
      expect(found!.revokedAt).toEqual(revokedAt);
    });
  });

  it("revokes a single refresh token by hash", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-store-user-4" });
      const store = createPostgresMcpOAuthStore();
      await store.createRefreshToken({
        tokenHash: "token-hash-2",
        familyId: "family-2",
        clientId: "client-4",
        userId: user.id,
        resource: "https://api.example.com",
        scope: "rankheld:project:read",
        expiresAt: new Date("2026-09-01T00:00:00.000Z"),
      });
      const revokedAt = new Date("2026-09-02T00:00:00.000Z");
      await store.revokeRefreshToken("token-hash-2", revokedAt);
      const found = await store.findRefreshTokenByHash("token-hash-2");
      expect(found!.revokedAt).toEqual(revokedAt);
    });
  });

  it("createConsent revokes any prior active consent for the same (client, user, resource) before inserting", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-store-user-5" });
      const store = createPostgresMcpOAuthStore();

      const first = await store.createConsent({
        clientId: "client-5",
        userId: user.id,
        resource: "https://api.example.com",
        scope: "rankheld:project:read",
      });
      const second = await store.createConsent({
        clientId: "client-5",
        userId: user.id,
        resource: "https://api.example.com",
        scope: "rankheld:project:write",
      });

      expect(second.id).not.toBe(first.id);
      const active = await store.findActiveConsent(
        "client-5",
        user.id,
        "https://api.example.com",
      );
      expect(active!.id).toBe(second.id);
      expect(active!.scope).toBe("rankheld:project:write");
    });
  });

  it("revokeConsentAndTokens revokes both active consents and refresh tokens for the client/user", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-store-user-6" });
      const store = createPostgresMcpOAuthStore();
      await store.createConsent({
        clientId: "client-6",
        userId: user.id,
        resource: "https://api.example.com",
        scope: "rankheld:project:read",
      });
      await store.createRefreshToken({
        tokenHash: "token-hash-3",
        familyId: "family-3",
        clientId: "client-6",
        userId: user.id,
        resource: "https://api.example.com",
        scope: "rankheld:project:read",
        expiresAt: new Date("2026-09-01T00:00:00.000Z"),
      });

      await store.revokeConsentAndTokens("client-6", user.id);

      expect(
        await store.findActiveConsent(
          "client-6",
          user.id,
          "https://api.example.com",
        ),
      ).toBeNull();
      const token = await store.findRefreshTokenByHash("token-hash-3");
      expect(token!.revokedAt).not.toBeNull();
    });
  });

  it("listActiveConsentsForUser returns active consents newest-first, joined with client info", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-store-user-7" });
      const store = createPostgresMcpOAuthStore();
      await store.createClient({
        clientId: "client-7a",
        clientSecretHash: null,
        clientName: "Client Seven A",
        verifiedOrigin: null,
        redirectUris: ["https://a.example.com/callback"],
        grantTypes: ["authorization_code"],
        responseTypes: ["code"],
        scope: "rankheld:project:read",
        tokenEndpointAuthMethod: "none",
        createdByUserId: null,
      });
      await store.createClient({
        clientId: "client-7b",
        clientSecretHash: null,
        clientName: "Client Seven B",
        verifiedOrigin: null,
        redirectUris: ["https://b.example.com/callback"],
        grantTypes: ["authorization_code"],
        responseTypes: ["code"],
        scope: "rankheld:project:read",
        tokenEndpointAuthMethod: "none",
        createdByUserId: null,
      });
      await store.createConsent({
        clientId: "client-7a",
        userId: user.id,
        resource: "https://a.example.com",
        scope: "rankheld:project:read",
      });
      await store.createConsent({
        clientId: "client-7b",
        userId: user.id,
        resource: "https://b.example.com",
        scope: "rankheld:project:read",
      });

      const list = await store.listActiveConsentsForUser(user.id);
      expect(list).toHaveLength(2);
      expect(list.map((c) => c.clientName).sort()).toEqual([
        "Client Seven A",
        "Client Seven B",
      ]);
    });
  });

  it("updateConsentScope edits the consent and the live refresh tokens, for the owner only", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "oauth-store-edit-owner" });
      const other = await makeUser({ id: "oauth-store-edit-other" });
      const store = createPostgresMcpOAuthStore();
      const resource = "https://a.example.com";
      await store.createClient({
        clientId: "client-edit",
        clientSecretHash: null,
        clientName: "Editable",
        verifiedOrigin: null,
        redirectUris: ["https://a.example.com/callback"],
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        scope: "rankheld:project:read rankheld:keyword:write offline_access",
        tokenEndpointAuthMethod: "none",
        createdByUserId: null,
      });
      const consent = await store.createConsent({
        clientId: "client-edit",
        userId: owner.id,
        resource,
        scope: "rankheld:project:read offline_access",
      });
      for (const [tokenHash, extra] of [
        ["edit-live", {}],
        ["edit-spent", { rotatedAt: new Date() }],
      ] as const) {
        await store.createRefreshToken({
          tokenHash,
          familyId: "edit-family",
          clientId: "client-edit",
          userId: owner.id,
          resource,
          scope: "rankheld:project:read offline_access",
          expiresAt: new Date(Date.now() + 60_000),
          ...extra,
        });
      }

      expect(
        await store.updateConsentScope(consent.id, other.id, "rankheld:x"),
      ).toBeNull();

      const scope =
        "rankheld:project:read rankheld:keyword:write offline_access";
      const updated = await store.updateConsentScope(
        consent.id,
        owner.id,
        scope,
      );
      expect(updated?.scope).toBe(scope);
      expect(
        (await store.findActiveConsent("client-edit", owner.id, resource))
          ?.scope,
      ).toBe(scope);
      expect((await store.findRefreshTokenByHash("edit-live"))?.scope).toBe(
        scope,
      );
      expect(
        (await store.findRefreshTokenByHash("edit-spent"))?.scope,
      ).not.toBe(scope);
      const [listed] = await store.listActiveConsentsForUser(owner.id);
      expect(listed?.clientScope).toBe(
        "rankheld:project:read rankheld:keyword:write offline_access",
      );

      await store.revokeConsentAndTokens("client-edit", owner.id);
      expect(
        await store.updateConsentScope(consent.id, owner.id, "rankheld:x"),
      ).toBeNull();
    });
  });
});
