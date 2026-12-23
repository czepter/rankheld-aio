// Freezes server/api/gsc/connections/[id]/sites.get.ts's current behavior
// exactly. Sub-project 5 moves this endpoint onto the service layer; this
// test is the gate that move must reproduce byte-for-byte.
//
// The Google client is stubbed at its boundary (getOAuthClient) — no
// network calls, ever. decryptToken runs for real; no test here asserts on,
// logs, or snapshots a token value.

import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { db } from "#server/db";
import { gscConnections } from "#server/db/schema.postgres";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

vi.mock("#server/utils/gsc-oauth", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#server/utils/gsc-oauth")>();
  return { ...actual, getOAuthClient: vi.fn() };
});

async function stubGoogleSitesResponse(siteEntry: unknown[]) {
  const { getOAuthClient } =
    (await import("#server/utils/gsc-oauth")) as unknown as {
      getOAuthClient: ReturnType<typeof vi.fn>;
    };
  getOAuthClient.mockResolvedValue({
    setCredentials: vi.fn(),
    request: vi.fn().mockResolvedValue({ data: { siteEntry } }),
  });
}

async function makeConnection(userId: string) {
  // encryptToken/decryptToken run for real here (see file header) — the
  // stored ciphertext must be a validly-shaped encrypted value for
  // decryptToken to accept it. The plaintext is a fixture placeholder, not
  // a real credential, and is never asserted on anywhere in this file.
  const { encryptToken } = await vi.importActual<
    typeof import("#server/utils/gsc-oauth")
  >("#server/utils/gsc-oauth");
  const [row] = await db
    .insert(gscConnections)
    .values({
      cuid: `test-conn-${userId}`,
      userId,
      googleAccountEmail: `${userId}@example.com`,
      accessTokenEncrypted: await encryptToken("fixture-access-plaintext"),
      refreshTokenEncrypted: await encryptToken("fixture-refresh-plaintext"),
      scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
      expiresAt: new Date(Date.now() + 3600_000),
    })
    .returning();
  return row!;
}

describeIntegration(
  "GET /api/gsc/connections/:id/sites characterization",
  () => {
    let handler: typeof import("#server/api/gsc/connections/[id]/sites.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/gsc/connections/[id]/sites.get"))
        .default;
    });

    beforeEach(() => vi.clearAllMocks());

    it("401s when not signed in", async () => {
      await withCleanDb(async () => {
        await mockSession(null);
        await expect(
          callEndpoint(handler, { params: { id: "1" } }),
        ).rejects.toMatchObject({ statusCode: 401 });
      });
    });

    it("400s on a non-integer connection id", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "sites-user-1" });
        await mockSession(user.id);
        await expect(
          callEndpoint(handler, { params: { id: "not-a-number" } }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("404s when the connection doesn't exist", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "sites-user-2" });
        await mockSession(user.id);
        await expect(
          callEndpoint(handler, { params: { id: "999999" } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("404s when the connection belongs to a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "sites-owner" });
        const other = await makeUser({ id: "sites-other" });
        const connection = await makeConnection(owner.id);
        await mockSession(other.id);
        await expect(
          callEndpoint(handler, { params: { id: String(connection.id) } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("returns filtered/mapped sites with verified/propertyType derived, no suggestion without projectCuid", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "sites-user-3" });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);
        await stubGoogleSitesResponse([
          { siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" },
          {
            siteUrl: "https://unverified.example.com/",
            permissionLevel: "siteUnverifiedUser",
          },
          { permissionLevel: "siteOwner" }, // no siteUrl -> filtered out
        ]);

        const result = await callEndpoint<{
          sites: Array<Record<string, unknown>>;
          suggestedSiteUrl: string | null;
        }>(handler, { params: { id: String(connection.id) } });

        expect(result.sites).toHaveLength(2);
        expect(result.sites[0]).toMatchObject({
          siteUrl: "sc-domain:example.com",
          permissionLevel: "siteOwner",
          propertyType: "domain",
          verified: true,
        });
        expect(result.sites[1]).toMatchObject({
          siteUrl: "https://unverified.example.com/",
          permissionLevel: "siteUnverifiedUser",
          propertyType: "url-prefix",
          verified: false,
        });
        expect(result.suggestedSiteUrl).toBeNull();
      });
    });

    it("suggests the matching site when projectCuid is owned by the caller", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "sites-user-4" });
        const project = await makeProject({
          userId: user.id,
          cuid: "sites-project-1",
          rootUrl: "https://example.com",
        });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);
        await stubGoogleSitesResponse([
          { siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" },
        ]);

        const result = await callEndpoint<{ suggestedSiteUrl: string | null }>(
          handler,
          {
            params: { id: String(connection.id) },
            query: { projectCuid: project.cuid },
          },
        );

        expect(result.suggestedSiteUrl).toBe("sc-domain:example.com");
        // RE-RECORDED: the response also carries the stored months, null while
        // the project has no property.
        expect(result).toMatchObject({ backfillMonths: null });
      });
    });

    it("returns the months stored for the project's property", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "sites-user-months" });
        const project = await makeProject({
          userId: user.id,
          cuid: "sites-project-months",
        });
        await makeGscProperty({ projectId: project.id, userId: user.id });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);
        await stubGoogleSitesResponse([]);

        const result = await callEndpoint(handler, {
          params: { id: String(connection.id) },
          query: { projectCuid: project.cuid },
        });

        expect(result).toMatchObject({ backfillMonths: 3 });
      });
    });

    it("returns no suggestion when projectCuid doesn't belong to the caller (does not 404)", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "sites-user-5" });
        const other = await makeUser({ id: "sites-other-2" });
        const project = await makeProject({
          userId: other.id,
          cuid: "sites-project-2",
          rootUrl: "https://example.com",
        });
        const connection = await makeConnection(owner.id);
        await mockSession(owner.id);
        await stubGoogleSitesResponse([
          { siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" },
        ]);

        const result = await callEndpoint<{ suggestedSiteUrl: string | null }>(
          handler,
          {
            params: { id: String(connection.id) },
            query: { projectCuid: project.cuid },
          },
        );

        expect(result.suggestedSiteUrl).toBeNull();
      });
    });
  },
);
