// Freezes server/api/projects/[cuid]/gsc-connect.post.ts's current behavior
// exactly. Sub-project 5 moves this endpoint onto the service layer; this
// test is the gate that move must reproduce byte-for-byte.
//
// #server/workers/queues is mocked to avoid a real BullMQ/Redis enqueue as
// a side effect of running this suite — only the queue call's arguments are
// asserted, never a token value.

import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  gscConnections,
  projectGscProperties,
  syncJobs,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { eq } from "drizzle-orm";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// What Google lists for the connection: the one thing that decides whether a
// property may be connected.
const google = vi.hoisted(() => ({ fetchSites: vi.fn() }));
vi.mock("#server/services/gsc/connections", () => google);

const site = (siteUrl: string, verified = true) => ({
  siteUrl,
  permissionLevel: verified ? "siteOwner" : "siteUnverifiedUser",
  propertyType: siteUrl.startsWith("sc-domain:") ? "domain" : "url-prefix",
  verified,
});

const gscBackfillAdd = vi.fn().mockResolvedValue(undefined);
vi.mock("#server/workers/queues", () => ({
  queues: { gscBackfill: { add: gscBackfillAdd } },
}));

async function makeConnection(userId: string) {
  const [row] = await db
    .insert(gscConnections)
    .values({
      cuid: `test-conn-${userId}`,
      userId,
      googleAccountEmail: `${userId}@example.com`,
      accessTokenEncrypted: "test-access-cipher",
      refreshTokenEncrypted: "test-refresh-cipher",
      scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
      expiresAt: new Date(Date.now() + 3600_000),
    })
    .returning();
  return row!;
}

describeIntegration(
  "POST /api/projects/:cuid/gsc-connect characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/gsc-connect.post").default;

    beforeAll(async () => {
      handler = (await import("#server/api/projects/[cuid]/gsc-connect.post"))
        .default;
    });

    beforeEach(() => {
      gscBackfillAdd.mockClear();
      google.fetchSites
        .mockReset()
        .mockResolvedValue([
          site("sc-domain:example.com"),
          site("sc-domain:new.com"),
          site("sc-domain:unverified.com", false),
        ]);
    });

    it("401s when not signed in", async () => {
      await withCleanDb(async () => {
        await mockSession(null);
        await expect(
          callEndpoint(handler, { params: { cuid: "x" }, body: {} }),
        ).rejects.toMatchObject({ statusCode: 401 });
      });
    });

    it("404s when the project doesn't exist or isn't owned by the caller", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-1" });
        await mockSession(user.id);
        await expect(
          callEndpoint(handler, {
            params: { cuid: "no-such-project" },
            body: {},
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("409s when the project already has a GSC property and reconnect isn't set", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-2" });
        const project = await makeProject({
          userId: user.id,
          cuid: "connect-project-409",
        });
        await makeGscProperty({ projectId: project.id, userId: user.id });
        await mockSession(user.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid },
            body: {
              gscConnectionId: 1,
              propertyUrl: "sc-domain:example.com",
              propertyType: "domain",
              backfillMonths: 3,
            },
          }),
        ).rejects.toMatchObject({ statusCode: 409 });
      });
    });

    it("404s when the GSC connection doesn't belong to the caller", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-3" });
        const other = await makeUser({ id: "connect-other-3" });
        const project = await makeProject({
          userId: user.id,
          cuid: "connect-project-3",
        });
        const connection = await makeConnection(other.id);
        await mockSession(user.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid },
            body: {
              gscConnectionId: connection.id,
              propertyUrl: "sc-domain:example.com",
              propertyType: "domain",
              backfillMonths: 3,
            },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("creates a new property, queues a backfill for every level, and returns the property id/cuid", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-4" });
        const project = await makeProject({
          userId: user.id,
          cuid: "connect-project-4",
        });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);

        const result = await callEndpoint<{
          gscPropertyId: number;
          gscPropertyCuid: string;
          message: string;
        }>(handler, {
          params: { cuid: project.cuid },
          body: {
            gscConnectionId: connection.id,
            propertyUrl: "sc-domain:example.com",
            propertyType: "domain",
            backfillMonths: 6,
          },
        });

        expect(result.gscPropertyCuid).toBeTruthy();
        expect(result.message).toBe("Backfill queued for 7 levels");
        // RE-RECORDED: one job per level and three-month window (6 months = 2).
        expect(gscBackfillAdd).toHaveBeenCalledTimes(14);

        const rows = await db
          .select()
          .from(projectGscProperties)
          .where(eq(projectGscProperties.id, result.gscPropertyId));
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          projectId: project.id,
          gscConnectionId: connection.id,
          propertyUrl: "sc-domain:example.com",
          propertyType: "domain",
          backfillMonths: 6,
          lastSyncStatus: "queued",
        });
      });
    });

    it("writes one queued sync_jobs row per level on a first connect", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-jobs" });
        const project = await makeProject({
          userId: user.id,
          cuid: "connect-project-jobs",
        });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);

        const result = await callEndpoint<{ gscPropertyId: number }>(handler, {
          params: { cuid: project.cuid },
          body: {
            gscConnectionId: connection.id,
            propertyUrl: "sc-domain:example.com",
            propertyType: "domain",
            backfillMonths: 6,
          },
        });

        const jobs = await db
          .select()
          .from(syncJobs)
          .where(eq(syncJobs.projectGscPropertyId, result.gscPropertyId));
        expect(jobs.map((job) => job.kind).sort()).toEqual(
          [
            "gsc-backfill:daily",
            "gsc-backfill:daily_country",
            "gsc-backfill:daily_page",
            "gsc-backfill:daily_page_country",
            "gsc-backfill:daily_query",
            "gsc-backfill:daily_query_country",
            "gsc-backfill:daily_query_page",
          ].sort(),
        );
        expect(jobs.every((job) => job.status === "queued")).toBe(true);
      });
    });

    it("updates the existing property on reconnect, keeping its backfillMonths when none is supplied", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-5" });
        const project = await makeProject({
          userId: user.id,
          cuid: "connect-project-5",
        });
        const existing = await makeGscProperty({
          projectId: project.id,
          userId: user.id,
          propertyUrl: "sc-domain:old.com",
          propertyType: "domain",
        });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);

        const result = await callEndpoint<{ gscPropertyId: number }>(handler, {
          params: { cuid: project.cuid },
          body: {
            gscConnectionId: connection.id,
            propertyUrl: "sc-domain:new.com",
            propertyType: "domain",
            backfillMonths: 0,
            reconnect: true,
          },
        });

        expect(result.gscPropertyId).toBe(existing.id);
        const rows = await db
          .select()
          .from(projectGscProperties)
          .where(eq(projectGscProperties.id, existing.id));
        expect(rows[0]).toMatchObject({
          propertyUrl: "sc-domain:new.com",
          gscConnectionId: connection.id,
          lastSyncStatus: "queued",
        });
        // backfillMonths default from makeGscProperty factory is 3 (not set
        // explicitly there) — 0 is falsy, so the original `||` fallback keeps it.
        expect(rows[0]!.backfillMonths).toBe(3);
      });
    });

    it.each([
      ["stored 16, no value", 16, undefined, 16],
      ["stored 16, 0", 16, 0, 16],
      ["stored 3, no value", 3, undefined, 3],
      ["stored 16, explicit 3", 16, 3, 3],
    ])(
      "on reconnect takes the months: %s",
      async (_name, stored, sent, expected) => {
        await withCleanDb(async () => {
          const user = await makeUser({ id: "connect-user-months" });
          const project = await makeProject({
            userId: user.id,
            cuid: "connect-project-months",
          });
          const existing = await makeGscProperty({
            projectId: project.id,
            userId: user.id,
          });
          await db
            .update(projectGscProperties)
            .set({ backfillMonths: stored })
            .where(eq(projectGscProperties.id, existing.id));
          const connection = await makeConnection(user.id);
          await mockSession(user.id);

          await callEndpoint(handler, {
            params: { cuid: project.cuid },
            body: {
              gscConnectionId: connection.id,
              propertyUrl: "sc-domain:example.com",
              propertyType: "domain",
              reconnect: true,
              ...(sent === undefined ? {} : { backfillMonths: sent }),
            },
          });

          const [row] = await db
            .select()
            .from(projectGscProperties)
            .where(eq(projectGscProperties.id, existing.id));
          expect(row!.backfillMonths).toBe(expected);
        });
      },
    );

    it("imports 16 months in 6 windows on a new connection without a value, newest first", async () => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-default" });
        const project = await makeProject({
          userId: user.id,
          cuid: "connect-project-default",
        });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);

        const result = await callEndpoint<{ gscPropertyId: number }>(handler, {
          params: { cuid: project.cuid },
          body: {
            gscConnectionId: connection.id,
            propertyUrl: "sc-domain:example.com",
            propertyType: "domain",
          },
        });

        const [row] = await db
          .select()
          .from(projectGscProperties)
          .where(eq(projectGscProperties.id, result.gscPropertyId));
        expect(row!.backfillMonths).toBe(16);
        expect(gscBackfillAdd).toHaveBeenCalledTimes(42);
        expect(gscBackfillAdd.mock.calls.map((call) => call[2])).toEqual(
          Array.from({ length: 42 }, (_, index) => ({
            priority: 10 + Math.floor(index / 7),
          })),
        );
        await expect(db.select().from(syncJobs)).resolves.toHaveLength(7);
      });
    });

    it.each([
      ["a property Google does not list", "sc-domain:someone-else.com"],
      ["a property the account has not verified", "sc-domain:unverified.com"],
    ])("422s for %s, and stores nothing", async (_name, propertyUrl) => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-6" });
        const project = await makeProject({
          userId: user.id,
          cuid: "connect-project-6",
        });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid },
            body: {
              gscConnectionId: connection.id,
              propertyUrl,
              propertyType: "domain",
              backfillMonths: 3,
            },
          }),
        ).rejects.toMatchObject({ statusCode: 422 });
        await expect(db.select().from(projectGscProperties)).resolves.toEqual(
          [],
        );
        expect(gscBackfillAdd).not.toHaveBeenCalled();
      });
    });

    it.each([
      ["an expired authorization", new Error("invalid_grant"), 422],
      ["Google being unreachable", new Error("socket hang up"), 503],
    ])("stores nothing on %s", async (_name, failure, statusCode) => {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "connect-user-7" });
        const project = await makeProject({
          userId: user.id,
          cuid: "connect-project-7",
        });
        const connection = await makeConnection(user.id);
        await mockSession(user.id);
        google.fetchSites.mockRejectedValue(failure);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid },
            body: {
              gscConnectionId: connection.id,
              propertyUrl: "sc-domain:example.com",
              propertyType: "domain",
              backfillMonths: 3,
            },
          }),
        ).rejects.toMatchObject({ statusCode });
        await expect(db.select().from(projectGscProperties)).resolves.toEqual(
          [],
        );
      });
    });
  },
);
