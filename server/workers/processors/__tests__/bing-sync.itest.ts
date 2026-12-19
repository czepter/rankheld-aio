import { UnrecoverableError } from "bullmq";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  bingConnections,
  bingTrafficDaily,
  projectBingSites,
  syncEvents,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  bingFixtures,
  fakeBingServer,
  resetBingFakes,
  wcf,
} from "#server/test/bing-fake-server";
import { makeBingSite, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { encryptToken } from "#server/utils/google-oauth";

// Hoisted above the imports by Vitest, so env.ts sees these values.
vi.hoisted(() => {
  process.env.BING_CLIENT_ID ??= "test-bing-client";
  process.env.BING_CLIENT_SECRET ??= "test-bing-secret";
  process.env.OAUTH_STATE_SECRET ??= "test-oauth-state-secret";
});

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("#server/emails/send", () => ({ sendEmail }));

const { processBingSync } = await import("../bing-sync");

/** A project with a Bing site whose connection holds a token valid for an hour. */
async function setup() {
  const user = await makeUser();
  const project = await makeProject({ userId: user.id });
  const [connection] = await db
    .insert(bingConnections)
    .values({
      cuid: `proc-${Math.random().toString(36).slice(2)}`,
      userId: user.id,
      accountEmail: "b@example.com",
      accessTokenEncrypted: await encryptToken("live-access"),
      refreshTokenEncrypted: await encryptToken("live-refresh"),
      scopes: ["webmaster.manage"],
      expiresAt: new Date(Date.now() + 3_600_000),
    })
    .returning();
  const site = await makeBingSite({
    projectId: project.id,
    bingConnectionId: connection!.id,
    siteUrl: "https://example.com/",
    lastSyncStatus: "queued",
  });
  return { user, project, connection: connection!, site };
}

const job = (projectId: number, siteId: number, id = "job-1") => ({
  id,
  data: { projectId, siteId, trigger: "scheduled" as const },
});

describeIntegration("processBingSync", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => resetBingFakes());

  it("syncs through the real transport, writes the data and the sync event, and frees the lock", async () => {
    await withCleanDb(async () => {
      const { project, site } = await setup();
      const server = fakeBingServer((request) =>
        request.methodName === "GetRankAndTrafficStats"
          ? {
              body: bingFixtures.traffic([
                { day: "2026-12-01", clicks: 3, impressions: 30 },
              ]),
            }
          : request.methodName === "GetLinkCounts"
            ? { body: bingFixtures.linkCounts([], 1) }
            : { body: wcf([]) },
      );

      expect(await processBingSync(job(project.id, site.id))).toEqual({
        status: "completed",
      });

      expect(await db.select().from(bingTrafficDaily)).toHaveLength(1);
      expect(
        server.requests.every(
          (request) => request.headers.authorization === "Bearer live-access",
        ),
      ).toBe(true);
      const [event] = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, project.id));
      expect(event?.type).toBe("bing-sync-complete");
      expect(await getRedis().get(`bing-sync-lock:${site.id}`)).toBeNull();
    });
  });

  it("does nothing while another job holds the lock and leaves that lock alone", async () => {
    await withCleanDb(async () => {
      const { project, site } = await setup();
      const server = fakeBingServer(() => ({ body: wcf([]) }));
      await getRedis().set(`bing-sync-lock:${site.id}`, "other-job", "EX", 60);

      expect(await processBingSync(job(project.id, site.id))).toEqual({
        status: "skipped",
        reason: "lock_exists",
      });

      expect(server.requests).toHaveLength(0);
      expect(await getRedis().get(`bing-sync-lock:${site.id}`)).toBe(
        "other-job",
      );
      await getRedis().del(`bing-sync-lock:${site.id}`);
    });
  });

  it("flags the connection, mails the owner once and stops retrying when Bing refuses the token", async () => {
    await withCleanDb(async () => {
      const { project, site, connection } = await setup();
      fakeBingServer(() => ({
        status: 400,
        body: { ErrorCode: 3, Message: "InvalidApiKey" },
      }));

      await expect(
        processBingSync(job(project.id, site.id)),
      ).rejects.toBeInstanceOf(UnrecoverableError);

      const [flagged] = await db
        .select()
        .from(bingConnections)
        .where(eq(bingConnections.id, connection.id));
      expect(flagged!.reauthRequiredAt).not.toBeNull();
      const [stored] = await db
        .select()
        .from(projectBingSites)
        .where(eq(projectBingSites.id, site.id));
      expect(stored!.lastSyncStatus).toBe("auth_expired");
      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(sendEmail.mock.calls[0]![0]).toMatchObject({
        template: "BingAuthExpired",
        props: { siteUrl: "https://example.com/" },
      });
      expect(await getRedis().get(`bing-sync-lock:${site.id}`)).toBeNull();

      // The next run does not call Bing and does not mail again.
      const second = await processBingSync(job(project.id, site.id, "job-2"));
      expect(second).toMatchObject({
        status: "skipped",
        reason: "reauth_required",
      });
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });
  });

  it("rethrows a rate limit as RATE_LIMIT, which the queue retries", async () => {
    await withCleanDb(async () => {
      const { project, site } = await setup();
      fakeBingServer(() => ({
        status: 400,
        body: { ErrorCode: 4, Message: "ThrottleUser" },
      }));

      const error = await processBingSync(job(project.id, site.id)).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(UnrecoverableError);
      expect((error as Error).message).toMatch(/^RATE_LIMIT: /);
      expect(await getRedis().get(`bing-sync-lock:${site.id}`)).toBeNull();
    });
  });
});
