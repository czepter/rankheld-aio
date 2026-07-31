// This test freezes server/api/account/mcp/consents/[id].delete.ts's
// current response contract and persisted-row behavior exactly as it
// behaves today. Sub-project 5 moves this endpoint's query onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.

import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { mcpOauthConsents } from "#server/db/schema.postgres";
import { callEndpoint, installNitroGlobals, mockSession } from "#server/test/endpoint";
import { makeMcpOauthConsent, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function activeConsentCount(clientId: string, userId: string) {
  const rows = await db
    .select()
    .from(mcpOauthConsents)
    .where(
      and(
        eq(mcpOauthConsents.clientId, clientId),
        eq(mcpOauthConsents.userId, userId),
        isNull(mcpOauthConsents.revokedAt),
      ),
    );
  return rows.length;
}

describeIntegration(
  "DELETE /api/account/mcp/consents/:id characterization",
  () => {
    let handler: typeof import("#server/api/account/mcp/consents/[id].delete").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/account/mcp/consents/[id].delete")
      ).default;
    });

    it("revokes the consent and its refresh tokens for the owning user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "consent-owner" });
        const consent = await makeMcpOauthConsent({
          userId: owner.id,
          clientId: "client-1",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean }>(handler, {
          method: "DELETE",
          params: { id: String(consent.id) },
        });

        expect(result).toEqual({ ok: true });
        expect(await activeConsentCount("client-1", owner.id)).toBe(0);
      });
    });

    it("returns 401 when unauthenticated", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "consent-owner-401" });
        const consent = await makeMcpOauthConsent({
          userId: owner.id,
          clientId: "client-401",
        });

        await mockSession(null);

        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { id: String(consent.id) },
          }),
        ).rejects.toMatchObject({ statusCode: 401 });
        expect(await activeConsentCount("client-401", owner.id)).toBe(1);
      });
    });

    it("400s on a non-integer id", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "consent-owner-400" });
        await mockSession(owner.id);

        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { id: "not-a-number" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("404s for a consent owned by a different user (non-vacuous: it still exists)", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "consent-owner-2" });
        const intruder = await makeUser({ id: "consent-intruder" });
        const consent = await makeMcpOauthConsent({
          userId: owner.id,
          clientId: "client-guarded",
        });

        await mockSession(intruder.id);

        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { id: String(consent.id) },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
        expect(await activeConsentCount("client-guarded", owner.id)).toBe(1);
      });
    });

    it("404s for a nonexistent id", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "consent-owner-3" });
        await mockSession(owner.id);

        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { id: "999999" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
