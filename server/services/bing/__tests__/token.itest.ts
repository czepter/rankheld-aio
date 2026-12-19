import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { bingConnections } from "#server/db/schema.postgres";
import { fakeBingServer, resetBingFakes } from "#server/test/bing-fake-server";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { decryptToken, encryptToken } from "#server/utils/google-oauth";

// Hoisted above the imports by Vitest, so env.ts sees these values.
vi.hoisted(() => {
  process.env.BING_CLIENT_ID ??= "test-bing-client";
  process.env.BING_CLIENT_SECRET ??= "test-bing-secret";
  process.env.OAUTH_STATE_SECRET ??= "test-oauth-state-secret";
});

const { getValidAccessToken } = await import("../token");

async function connection(expiresInMs: number) {
  const user = await makeUser();
  const [row] = await db
    .insert(bingConnections)
    .values({
      cuid: `tok-${Math.random().toString(36).slice(2)}`,
      userId: user.id,
      accountEmail: "t@example.com",
      accessTokenEncrypted: await encryptToken("old-access"),
      refreshTokenEncrypted: await encryptToken("old-refresh"),
      scopes: ["webmaster.manage"],
      expiresAt: new Date(Date.now() + expiresInMs),
    })
    .returning();
  return row!;
}

async function stored(id: number) {
  const [row] = await db
    .select()
    .from(bingConnections)
    .where(eq(bingConnections.id, id));
  return row!;
}

describeIntegration("Bing token refresh against the database", () => {
  beforeAll(() => undefined);
  afterEach(() => resetBingFakes());

  it("returns the stored token while it is valid and does not call Bing", async () => {
    await withCleanDb(async () => {
      const row = await connection(3600_000);
      const server = fakeBingServer(() => ({ status: 500 }));

      expect(await getValidAccessToken(row)).toBe("old-access");
      expect(server.requests).toHaveLength(0);
    });
  });

  it("refreshes an expiring token and persists the rotated refresh token", async () => {
    await withCleanDb(async () => {
      const row = await connection(30_000);
      const server = fakeBingServer(() => ({
        body: {
          access_token: "new-access",
          refresh_token: "new-refresh",
          token_type: "bearer",
          expires_in: 3599,
        },
      }));

      expect(await getValidAccessToken(row)).toBe("new-access");

      const form = server.requests[0]!.params;
      expect(form.get("grant_type")).toBe("refresh_token");
      expect(form.get("refresh_token")).toBe("old-refresh");
      const after = await stored(row.id);
      expect(await decryptToken(after.accessTokenEncrypted)).toBe("new-access");
      expect(await decryptToken(after.refreshTokenEncrypted)).toBe(
        "new-refresh",
      );
      expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + 3000_000);

      // The next caller reuses the persisted token.
      expect(await getValidAccessToken(after)).toBe("new-access");
      expect(server.requests).toHaveLength(1);
    });
  });

  it("keeps the stored refresh token when Bing does not rotate it", async () => {
    await withCleanDb(async () => {
      const row = await connection(-1000);
      fakeBingServer(() => ({
        body: { access_token: "new-access", token_type: "bearer", expires_in: 3599 },
      }));

      await getValidAccessToken(row);

      const after = await stored(row.id);
      expect(await decryptToken(after.refreshTokenEncrypted)).toBe(
        "old-refresh",
      );
    });
  });

  it("an invalid_grant raises AUTH_ERROR and leaves the stored tokens alone", async () => {
    await withCleanDb(async () => {
      const row = await connection(-1000);
      fakeBingServer(() => ({ status: 400, body: { error: "invalid_grant" } }));

      await expect(getValidAccessToken(row)).rejects.toMatchObject({
        code: "AUTH_ERROR",
      });
      const after = await stored(row.id);
      expect(await decryptToken(after.accessTokenEncrypted)).toBe("old-access");
    });
  });
});
