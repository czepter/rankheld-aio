import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  bingConnections,
  bingQueryWeekly,
  projectBingSites,
} from "#server/db/schema.postgres";
import {
  bingFixtures,
  fakeBingServer,
  resetBingFakes,
} from "#server/test/bing-fake-server";
import {
  makeBingConnection,
  makeBingQueryWeekly,
  makeBingSite,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { encryptToken } from "#server/utils/google-oauth";

// Hoisted above the imports by Vitest, so env.ts sees these values.
vi.hoisted(() => {
  process.env.BING_CLIENT_ID ??= "test-bing-client";
  process.env.BING_CLIENT_SECRET ??= "test-bing-secret";
  process.env.OAUTH_STATE_SECRET ??= "test-oauth-state-secret";
});

vi.mock("#server/utils/bing-sync", () => ({ enqueueBingSync: vi.fn() }));

const { enqueueBingSync } = await import("#server/utils/bing-sync");
const { connectBingSite } = await import("../connect");
const { disconnectBingSite } = await import("../disconnect");
const { getBingStatus } = await import("../status");
const { pruneAbandonedBingConnections, pruneAllAbandonedBingConnections } =
  await import("../prune");

/** A connection whose tokens decrypt and that is valid for an hour. */
async function liveConnection(
  userId: string,
  options: { scopes?: string[]; reauth?: boolean } = {},
) {
  const [row] = await db
    .insert(bingConnections)
    .values({
      cuid: `live-${Math.random().toString(36).slice(2)}`,
      userId,
      accountEmail: "live@example.com",
      accessTokenEncrypted: await encryptToken("live-access"),
      refreshTokenEncrypted: await encryptToken("live-refresh"),
      scopes: options.scopes ?? ["webmaster.manage"],
      expiresAt: new Date(Date.now() + 3600_000),
      reauthRequiredAt: options.reauth ? new Date() : null,
    })
    .returning({ id: bingConnections.id });
  return row!;
}

function bingSees(sites: { url: string; verified?: boolean }[]) {
  return fakeBingServer((request) =>
    request.methodName === "GetUserSites"
      ? { body: bingFixtures.sites(sites) }
      : { status: 404 },
  );
}

describeIntegration("Bing connection lifecycle", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => resetBingFakes());

  it("connects a verified site, queues the first sync and answers with the site cuid", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const connection = await liveConnection(user.id);
      bingSees([{ url: "https://example.com/" }]);

      const result = await connectBingSite(user.id, project.cuid, {
        bingConnectionId: connection.id,
        siteUrl: "https://example.com/",
      });

      const [site] = await db
        .select()
        .from(projectBingSites)
        .where(eq(projectBingSites.projectId, project.id));
      expect(site).toMatchObject({
        cuid: result.siteCuid,
        bingConnectionId: connection.id,
        siteUrl: "https://example.com/",
        lastSyncStatus: "queued",
        canSubmit: true,
      });
      expect(enqueueBingSync).toHaveBeenCalledWith({
        projectId: project.id,
        siteId: site!.id,
        trigger: "connect",
      });
    });
  });

  it("refuses a site the account cannot see or has not verified with 422 and writes nothing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const connection = await liveConnection(user.id);
      bingSees([
        { url: "https://other.test/" },
        { url: "https://example.com/", verified: false },
      ]);

      for (const siteUrl of ["https://nope.test/", "https://example.com/"]) {
        await expect(
          connectBingSite(user.id, project.cuid, {
            bingConnectionId: connection.id,
            siteUrl,
          }),
        ).rejects.toMatchObject({ statusCode: 422 });
      }
      expect(await db.select().from(projectBingSites)).toHaveLength(0);
      expect(enqueueBingSync).not.toHaveBeenCalled();
    });
  });

  it("maps a refused token to 422 and a Bing outage to 502", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const connection = await liveConnection(user.id);
      const input = {
        bingConnectionId: connection.id,
        siteUrl: "https://example.com/",
      };

      fakeBingServer(() => ({ status: 401, body: {} }));
      await expect(
        connectBingSite(user.id, project.cuid, input),
      ).rejects.toMatchObject({
        statusCode: 422,
        data: { code: "bing_reauth_required" },
      });

      fakeBingServer(() => ({ status: 500, body: {} }));
      await expect(
        connectBingSite(user.id, project.cuid, input),
      ).rejects.toMatchObject({ statusCode: 502 });
    });
  });

  it("409s when the project already has a site, unless reconnecting", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const oldConnection = await makeBingConnection({
        userId: user.id,
        reauthRequiredAt: new Date(),
      });
      const site = await makeBingSite({
        projectId: project.id,
        bingConnectionId: oldConnection.id,
        siteUrl: "https://example.com/",
        lastSyncStatus: "failed",
      });
      const fresh = await liveConnection(user.id, { reauth: true });
      bingSees([{ url: "https://example.com/" }]);
      const input = {
        bingConnectionId: fresh.id,
        siteUrl: "https://example.com/",
      };

      await expect(
        connectBingSite(user.id, project.cuid, input),
      ).rejects.toMatchObject({ statusCode: 409 });

      await connectBingSite(user.id, project.cuid, {
        ...input,
        reconnect: true,
      });

      const sites = await db.select().from(projectBingSites);
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({
        id: site.id,
        bingConnectionId: fresh.id,
        lastSyncStatus: "queued",
      });
      const [connection] = await db
        .select()
        .from(bingConnections)
        .where(eq(bingConnections.id, fresh.id));
      expect(connection!.reauthRequiredAt).toBeNull();
      expect(enqueueBingSync).toHaveBeenCalledTimes(1);
    });
  });

  it("404s for a foreign project and for a connection of another user", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const other = await makeUser();
      const mine = await makeProject({ userId: user.id });
      const theirs = await makeProject({ userId: other.id });
      const myConnection = await liveConnection(user.id);
      const theirConnection = await liveConnection(other.id);
      bingSees([{ url: "https://example.com/" }]);
      const siteUrl = "https://example.com/";

      await expect(
        connectBingSite(user.id, theirs.cuid, {
          bingConnectionId: myConnection.id,
          siteUrl,
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        connectBingSite(user.id, mine.cuid, {
          bingConnectionId: theirConnection.id,
          siteUrl,
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(await db.select().from(projectBingSites)).toHaveLength(0);
    });
  });

  it("answers 503 bing_not_configured when the instance has no client", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const connection = await liveConnection(user.id);
      const saved = process.env.BING_CLIENT_ID;
      delete process.env.BING_CLIENT_ID;
      try {
        await expect(
          connectBingSite(user.id, project.cuid, {
            bingConnectionId: connection.id,
            siteUrl: "https://example.com/",
          }),
        ).rejects.toMatchObject({
          statusCode: 503,
          message: "bing_not_configured",
        });
      } finally {
        process.env.BING_CLIENT_ID = saved;
      }
    });
  });

  it("stores canSubmit false for a read-only grant and null for unknown scopes", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const readOnly = await makeProject({ userId: user.id });
      const unknown = await makeProject({ userId: user.id });
      const readConnection = await liveConnection(user.id, {
        scopes: ["webmaster.read"],
      });
      const otherConnection = await liveConnection(user.id, { scopes: ["x"] });
      bingSees([{ url: "https://example.com/" }]);
      const siteUrl = "https://example.com/";

      await connectBingSite(user.id, readOnly.cuid, {
        bingConnectionId: readConnection.id,
        siteUrl,
      });
      await connectBingSite(user.id, unknown.cuid, {
        bingConnectionId: otherConnection.id,
        siteUrl,
      });

      const rows = await db.select().from(projectBingSites);
      const byProject = new Map(rows.map((r) => [r.projectId, r.canSubmit]));
      expect(byProject.get(readOnly.id)).toBe(false);
      expect(byProject.get(unknown.id)).toBeNull();
    });
  });

  it("disconnects: deletes the site, its data and the orphaned connection", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const connection = await makeBingConnection({ userId: user.id });
      const site = await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection.id,
      });
      await makeBingQueryWeekly({
        siteId: site.id,
        periodDate: "2026-12-07",
        query: "kaffee",
        clicks: 3,
      });

      const result = await disconnectBingSite({
        projectCuid: project.cuid,
        userId: user.id,
      });

      expect(result).toEqual({ disconnected: true, deletedConnection: true });
      expect(await db.select().from(projectBingSites)).toHaveLength(0);
      expect(await db.select().from(bingQueryWeekly)).toHaveLength(0);
      expect(await db.select().from(bingConnections)).toHaveLength(0);
    });
  });

  it("disconnect keeps a connection another project still uses", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const first = await makeProject({ userId: user.id });
      const second = await makeProject({ userId: user.id });
      const connection = await makeBingConnection({ userId: user.id });
      await makeBingSite({
        projectId: first.id,
        bingConnectionId: connection.id,
      });
      await makeBingSite({
        projectId: second.id,
        bingConnectionId: connection.id,
      });

      const result = await disconnectBingSite({
        projectCuid: first.cuid,
        userId: user.id,
      });

      expect(result).toEqual({ disconnected: true, deletedConnection: false });
      expect(await db.select().from(bingConnections)).toHaveLength(1);
      expect(await db.select().from(projectBingSites)).toHaveLength(1);
    });
  });

  it("disconnect without a site is a no-op, and a foreign project is a 404 that deletes nothing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const other = await makeUser();
      const mine = await makeProject({ userId: user.id });
      const theirs = await makeProject({ userId: other.id });
      const connection = await makeBingConnection({ userId: other.id });
      await makeBingSite({
        projectId: theirs.id,
        bingConnectionId: connection.id,
      });

      expect(
        await disconnectBingSite({ projectCuid: mine.cuid, userId: user.id }),
      ).toEqual({ disconnected: false, deletedConnection: false });
      await expect(
        disconnectBingSite({ projectCuid: theirs.cuid, userId: user.id }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(await db.select().from(projectBingSites)).toHaveLength(1);
      expect(await db.select().from(bingConnections)).toHaveLength(1);
    });
  });

  it("reports the status gate: missing, ok, reauth", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      expect(await getBingStatus(user.id, project.cuid)).toMatchObject({
        connected: false,
        gate: "missing",
        site: null,
        datasets: [],
      });

      const connection = await makeBingConnection({
        userId: user.id,
        accountEmail: "me@example.com",
      });
      await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection.id,
        siteUrl: "https://example.com/",
        canSubmit: true,
      });
      expect(await getBingStatus(user.id, project.cuid)).toMatchObject({
        connected: true,
        gate: "ok",
        site: { url: "https://example.com/", canSubmit: true },
        connection: { id: connection.id, accountEmail: "me@example.com" },
        reauthRequiredAt: null,
      });

      await db
        .update(bingConnections)
        .set({ reauthRequiredAt: new Date() })
        .where(eq(bingConnections.id, connection.id));
      const status = await getBingStatus(user.id, project.cuid);
      expect(status.gate).toBe("reauth");
      expect(status.reauthRequiredAt).not.toBeNull();
    });
  });

  it("status of a foreign project is a 404", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const other = await makeUser();
      const theirs = await makeProject({ userId: other.id });
      await expect(getBingStatus(user.id, theirs.cuid)).rejects.toMatchObject({
        statusCode: 404,
      });
    });
  });

  it("prunes only old connections no site references", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const other = await makeUser();
      const project = await makeProject({ userId: user.id });
      const old = new Date(Date.now() - 2 * 3600_000);
      const staleMine = await makeBingConnection({ userId: user.id });
      const staleTheirs = await makeBingConnection({ userId: other.id });
      const bound = await makeBingConnection({ userId: user.id });
      const young = await makeBingConnection({ userId: user.id });
      await makeBingSite({ projectId: project.id, bingConnectionId: bound.id });
      for (const row of [staleMine, staleTheirs, bound]) {
        await db
          .update(bingConnections)
          .set({ createdAt: old })
          .where(eq(bingConnections.id, row.id));
      }

      expect(await pruneAbandonedBingConnections(user.id)).toBe(1);
      let ids = (await db.select().from(bingConnections)).map((r) => r.id);
      expect(ids.sort()).toEqual([staleTheirs.id, bound.id, young.id].sort());

      expect(await pruneAllAbandonedBingConnections()).toBe(1);
      ids = (await db.select().from(bingConnections)).map((r) => r.id);
      expect(ids.sort()).toEqual([bound.id, young.id].sort());
    });
  });
});
