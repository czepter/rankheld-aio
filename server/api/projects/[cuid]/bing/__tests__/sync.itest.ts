// The Bing sync routes: 401 without a session, 404 for a foreign project, the
// 409 refusals of a manual sync and the overview payload. TEST_DATABASE_URL only.

import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { projectBingSites } from "#server/db/schema.postgres";
import * as bingSyncRunRepo from "#server/repositories/bing-sync-run.repo";
import * as syncEventRepo from "#server/repositories/sync-event.repo";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeBingConnection,
  makeBingSite,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/utils/bing-sync", () => ({ enqueueBingSync: vi.fn() }));

const { enqueueBingSync } = await import("#server/utils/bing-sync");

type Handler = import("h3").EventHandler;

describeIntegration("Bing sync routes", () => {
  let syncPost: Handler;
  let overviewGet: Handler;

  beforeAll(async () => {
    syncPost = (await import("../sync.post")).default as unknown as Handler;
    overviewGet = (await import("../sync-overview.get"))
      .default as unknown as Handler;
  });
  beforeEach(() => vi.clearAllMocks());

  it("answers 401 without a session", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      for (const handler of [syncPost, overviewGet]) {
        await expect(
          callEndpoint(handler, { params: { cuid: "any" } }),
        ).rejects.toMatchObject({ statusCode: 401 });
      }
    });
  });

  it("answers 404 for a foreign project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await mockSession((await makeUser()).id);
      for (const handler of [syncPost, overviewGet]) {
        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      }
      expect(enqueueBingSync).not.toHaveBeenCalled();
    });
  });

  it("answers the overview of a project without Bing with 200 and connected: false", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await mockSession(owner.id);

      expect(
        await callEndpoint(overviewGet, { params: { cuid: project.cuid } }),
      ).toEqual({
        connected: false,
        gate: "missing",
        site: null,
        datasets: [],
        runs: [],
        events: [],
      });
    });
  });

  it("lists the newest run per dataset, recent runs and only the Bing events", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const connection = await makeBingConnection({ userId: owner.id });
      const site = await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection.id,
        siteUrl: "https://example.com/",
        lastSyncStatus: "partial",
      });
      const first = await bingSyncRunRepo.insertRun({
        projectBingSiteId: site.id,
        dataset: "traffic",
        trigger: "schedule",
      });
      await bingSyncRunRepo.finishRun(first.id, {
        status: "failed",
        errorCode: "TRANSIENT",
      });
      const second = await bingSyncRunRepo.insertRun({
        projectBingSiteId: site.id,
        dataset: "traffic",
        trigger: "manual",
      });
      await bingSyncRunRepo.finishRun(second.id, {
        status: "ok",
        rowsWritten: 12,
      });
      await syncEventRepo.insertEvent({
        projectId: project.id,
        type: "bing-sync-complete",
        title: "Bing-Abgleich abgeschlossen",
        detail: "12 Zeilen",
        metadata: {
          kind: "manual",
          datasets: { traffic: { status: "ok", rows: 12 } },
        },
        createdAt: new Date(),
      });
      await syncEventRepo.insertEvent({
        projectId: project.id,
        type: "serp-measurement-complete",
        title: "x",
        detail: null,
        metadata: {},
        createdAt: new Date(),
      });
      await mockSession(owner.id);

      const overview = await callEndpoint<{
        connected: boolean;
        gate: string;
        site: { siteUrl: string; lastSyncStatus: string };
        datasets: { dataset: string; status: string; rowsWritten: number }[];
        runs: unknown[];
        events: { type: string; message: unknown }[];
      }>(overviewGet, { params: { cuid: project.cuid } });

      expect(overview).toMatchObject({
        connected: true,
        gate: "ok",
        site: { siteUrl: "https://example.com/", lastSyncStatus: "partial" },
        datasets: [{ dataset: "traffic", status: "ok", rowsWritten: 12 }],
      });
      expect(overview.runs).toHaveLength(2);
      expect(overview.events).toHaveLength(1);
      expect(overview.events[0]).toMatchObject({
        type: "bing-sync-complete",
        message: {
          code: "bing_sync_done",
          params: { rows: 12, failedDatasets: 0 },
        },
      });
    });
  });

  it("queues a manual sync, marks the site queued and answers 409 on the second click", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const connection = await makeBingConnection({ userId: owner.id });
      const site = await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection.id,
        lastSyncStatus: "ok",
      });
      await mockSession(owner.id);

      expect(
        await callEndpoint(syncPost, {
          params: { cuid: project.cuid },
          method: "POST",
        }),
      ).toEqual({ queued: true });
      expect(enqueueBingSync).toHaveBeenCalledWith({
        projectId: project.id,
        siteId: site.id,
        trigger: "manual",
      });
      const [stored] = await db
        .select()
        .from(projectBingSites)
        .where(eq(projectBingSites.id, site.id));
      expect(stored!.lastSyncStatus).toBe("queued");

      await expect(
        callEndpoint(syncPost, {
          params: { cuid: project.cuid },
          method: "POST",
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        statusMessage: "bing_sync_in_progress",
      });
      expect(enqueueBingSync).toHaveBeenCalledTimes(1);
    });
  });

  it("queues again when the queued status is old enough to be a lost job", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const connection = await makeBingConnection({ userId: owner.id });
      const site = await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection.id,
        lastSyncStatus: "running",
      });
      await db
        .update(projectBingSites)
        .set({ updatedAt: new Date(Date.now() - 2 * 3_600_000) })
        .where(eq(projectBingSites.id, site.id));
      await mockSession(owner.id);

      expect(
        await callEndpoint(syncPost, {
          params: { cuid: project.cuid },
          method: "POST",
        }),
      ).toEqual({ queued: true });
    });
  });

  it("answers 409 without a site and while the connection needs a reconnect", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const bare = await makeProject({ userId: owner.id });
      const reauth = await makeProject({ userId: owner.id });
      const connection = await makeBingConnection({
        userId: owner.id,
        reauthRequiredAt: new Date(),
      });
      await makeBingSite({
        projectId: reauth.id,
        bingConnectionId: connection.id,
      });
      await mockSession(owner.id);

      await expect(
        callEndpoint(syncPost, {
          params: { cuid: bare.cuid },
          method: "POST",
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        statusMessage: "bing_not_connected",
      });
      await expect(
        callEndpoint(syncPost, {
          params: { cuid: reauth.cuid },
          method: "POST",
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        statusMessage: "bing_reauth_required",
      });
      expect(enqueueBingSync).not.toHaveBeenCalled();
    });
  });
});
