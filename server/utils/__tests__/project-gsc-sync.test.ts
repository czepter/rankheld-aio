import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "#server/db";
import {
  gscConnections,
  gscDaily,
  gscDailyCountry,
  gscDailyPage,
  gscDailyPageCountry,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  projectGscProperties,
  projects,
  syncEvents,
  syncJobs,
  user,
} from "#server/db/schema.postgres";
import { eq } from "drizzle-orm";
import {
  enqueueGscBackfill,
  enqueueGscIncremental,
} from "#server/utils/gsc-sync";
import { publishProjectEvent } from "#server/utils/events";
import {
  assertProjectHasNoGscAccount,
  disconnectProjectGscAccount,
  getProjectGscSyncOverview,
  listProjectSyncEvents,
  queueProjectGscBackfillForProject,
  updateLatestProjectSyncJobStatus,
} from "#server/utils/project-gsc-sync";

vi.mock("#server/utils/gsc-sync", () => ({
  enqueueGscBackfill: vi.fn(),
  enqueueGscIncremental: vi.fn(),
  GSC_BACKFILL_LEVELS: [
    "daily",
    "daily_query",
    "daily_page",
    "daily_query_page",
    "daily_country",
    "daily_query_country",
    "daily_page_country",
  ],
}));

vi.mock("#server/utils/events", () => ({
  createProgressEvent: (
    task: string,
    percentComplete: number,
    etaSeconds: number,
    level?: string,
  ) => ({
    type: "progress",
    timestamp: new Date().toISOString(),
    metadata: {
      task,
      percent_complete: percentComplete,
      eta_seconds: etaSeconds,
      ...(level ? { level } : {}),
    },
  }),
  publishProjectEvent: vi.fn(),
}));

const mockedEnqueueGscBackfill = vi.mocked(enqueueGscBackfill);
const mockedEnqueueGscIncremental = vi.mocked(enqueueGscIncremental);
const mockedPublishProjectEvent = vi.mocked(publishProjectEvent);

describe("queueProjectGscBackfillForProject", () => {
  const testUserId = "test-user-project-gsc-sync";
  const projectCuid = "test-project-gsc-sync";
  const projectWithoutPropertyCuid = "test-project-gsc-sync-empty";
  let projectId: number;
  let projectWithoutPropertyId: number;
  let connectionId: number;
  let propertyId: number;

  beforeEach(async () => {
    mockedEnqueueGscBackfill.mockReset();
    mockedEnqueueGscIncremental.mockReset();
    mockedPublishProjectEvent.mockReset();

    await db.delete(projects).where(eq(projects.userId, testUserId));
    await db
      .delete(gscConnections)
      .where(eq(gscConnections.userId, testUserId));
    await db.delete(user).where(eq(user.id, testUserId));

    await db.insert(user).values({
      id: testUserId,
      name: "Project GSC Sync Test User",
      email: "project-gsc-sync@example.com",
      emailVerified: true,
    });

    const projectRows = await db
      .insert(projects)
      .values([
        {
          cuid: projectCuid,
          userId: testUserId,
          name: "Project With Property",
          rootUrl: "https://example.com",
        },
        {
          cuid: projectWithoutPropertyCuid,
          userId: testUserId,
          name: "Project Without Property",
          rootUrl: "https://empty.example.com",
        },
      ])
      .returning();

    projectId = projectRows[0]!.id;
    projectWithoutPropertyId = projectRows[1]!.id;

    const connectionRows = await db
      .insert(gscConnections)
      .values({
        cuid: "test-project-gsc-sync-connection",
        userId: testUserId,
        googleAccountEmail: "gsc-sync@example.com",
        accessTokenEncrypted: "access",
        refreshTokenEncrypted: "refresh",
        scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
        expiresAt: new Date(Date.now() + 60_000),
      })
      .returning();

    connectionId = connectionRows[0]!.id;

    const propertyRows = await db
      .insert(projectGscProperties)
      .values({
        cuid: "test-project-gsc-sync-property",
        projectId,
        gscConnectionId: connectionId,
        propertyUrl: "sc-domain:example.com",
        propertyType: "domain",
        backfillMonths: 3,
      })
      .returning();

    propertyId = propertyRows[0]!.id;
  });

  afterAll(async () => {
    await db.delete(projects).where(eq(projects.userId, testUserId));
    await db
      .delete(gscConnections)
      .where(eq(gscConnections.userId, testUserId));
    await db.delete(user).where(eq(user.id, testUserId));
  });

  it("queues backfill for each connected property owned by the user", async () => {
    const result = await queueProjectGscBackfillForProject({
      projectCuid,
      userId: testUserId,
    });

    expect(result).toEqual({
      projectId,
      queuedProperties: 1,
    });
    expect(mockedEnqueueGscBackfill).toHaveBeenCalledWith({
      projectGscPropertyId: propertyId,
      projectId,
    });
    expect(mockedPublishProjectEvent).toHaveBeenCalledWith(
      projectId,
      {
        type: "progress",
        timestamp: expect.any(String),
        metadata: {
          task: "gsc-backfill queued",
          percent_complete: 0,
          eta_seconds: 0,
        },
      },
      {
        projectGscPropertyId: propertyId,
      },
    );

    const queuedJobs = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(queuedJobs).toHaveLength(7);
    expect(queuedJobs.map((job) => job.status)).toEqual(
      Array.from({ length: 7 }, () => "queued"),
    );
  });

  it("queues incremental sync instead of backfill when GSC data already exists", async () => {
    await db.insert(gscDaily).values({
      projectGscPropertyId: propertyId,
      date: "2026-06-04",
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 3,
    });

    const result = await queueProjectGscBackfillForProject({
      projectCuid,
      userId: testUserId,
    });

    expect(result).toEqual({
      projectId,
      queuedProperties: 1,
    });
    expect(mockedEnqueueGscBackfill).not.toHaveBeenCalled();
    expect(mockedEnqueueGscIncremental).toHaveBeenCalledWith({
      projectGscPropertyId: propertyId,
      projectId,
    });
    expect(mockedPublishProjectEvent).toHaveBeenCalledWith(
      projectId,
      {
        type: "progress",
        timestamp: expect.any(String),
        metadata: {
          task: "gsc-incremental queued",
          percent_complete: 0,
          eta_seconds: 0,
        },
      },
      {
        projectGscPropertyId: propertyId,
      },
    );

    const queuedJobs = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(queuedJobs).toHaveLength(1);
    expect(queuedJobs[0]).toEqual(
      expect.objectContaining({
        kind: "gsc-incremental",
        status: "queued",
        payload: { windowDays: 5 },
      }),
    );
  });

  it("reports no connected properties instead of silently queueing nothing", async () => {
    await expect(
      queueProjectGscBackfillForProject({
        projectCuid: projectWithoutPropertyCuid,
        userId: testUserId,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "No Google Search Console property connected",
    });

    expect(mockedEnqueueGscBackfill).not.toHaveBeenCalled();
    expect(projectWithoutPropertyId).toBeGreaterThan(0);
  });

  it("blocks connecting another GSC account while the project already has one", async () => {
    await expect(assertProjectHasNoGscAccount(projectId)).rejects.toMatchObject(
      {
        statusCode: 409,
        message: "Google Search Console account already connected",
      },
    );
  });

  it("allows reconnecting an existing GSC account when explicitly requested", async () => {
    await expect(
      assertProjectHasNoGscAccount(projectId, { allowExisting: true }),
    ).resolves.toBeUndefined();
  });

  it("disconnects the project's GSC account and removes orphaned OAuth connections", async () => {
    const result = await disconnectProjectGscAccount({
      projectCuid,
      userId: testUserId,
    });

    expect(result).toEqual({
      disconnectedProperties: 1,
      deletedConnections: 1,
    });

    const remainingProperties = await db
      .select()
      .from(projectGscProperties)
      .where(eq(projectGscProperties.projectId, projectId));
    const remainingConnections = await db
      .select()
      .from(gscConnections)
      .where(eq(gscConnections.id, connectionId));

    expect(remainingProperties).toHaveLength(0);
    expect(remainingConnections).toHaveLength(0);
  });

  it("returns one connected property, quota, backfill status, and first sync log page", async () => {
    await db.insert(syncEvents).values({
      cuid: "test-project-gsc-sync-event-1",
      projectId,
      projectGscPropertyId: propertyId,
      type: "progress",
      title: "gsc-backfill daily",
      detail: "50 %",
      metadata: {
        task: "gsc-backfill daily",
        percent_complete: 50,
        level: "daily",
      },
      createdAt: new Date("2026-06-03T18:00:00.000Z"),
    });
    await db.insert(syncJobs).values({
      cuid: "test-project-gsc-sync-job-1",
      projectId,
      projectGscPropertyId: propertyId,
      kind: "gsc-backfill:daily",
      status: "running",
      payload: { level: "daily", percentComplete: 50 },
      startedAt: new Date("2026-06-03T18:00:00.000Z"),
    });

    const result = await getProjectGscSyncOverview({
      projectCuid,
      userId: testUserId,
      quotaStatusForEmail: async (email) => ({
        allowed: true,
        remaining: email === "gsc-sync@example.com" ? 997 : 0,
        resetAt: 1_800_000_000,
      }),
    });

    expect(result.property).toEqual(
      expect.objectContaining({
        id: propertyId,
        propertyUrl: "sc-domain:example.com",
        propertyType: "domain",
        backfillMonths: 3,
        googleAccountEmail: "gsc-sync@example.com",
      }),
    );
    expect(result.quota).toEqual({
      googleAccountEmail: "gsc-sync@example.com",
      limit: 1000,
      windowSeconds: 3600,
      remaining: 997,
      resetAt: "2027-01-15T08:00:00.000Z",
      allowed: true,
    });
    expect(result.backfill).toEqual(
      expect.objectContaining({
        configuredMonths: 3,
        status: "running",
        currentTask: "Täglich Backfill",
        currentLevel: "daily",
        percentComplete: 50,
      }),
    );
    expect(result.backfill.levels[0]).toEqual(
      expect.objectContaining({
        level: "daily",
        label: "Täglich",
        status: "running",
        percentComplete: 50,
      }),
    );
    expect(result.events.items).toHaveLength(1);
    expect(result.events.items[0]).toEqual(
      expect.objectContaining({
        type: "progress",
        title: "gsc-backfill daily",
        detail: "50 %",
      }),
    );
    expect(result.lastActivity).toEqual(result.events.items[0]);
  });

  it("reports covered backfill levels as completed when job records are missing", async () => {
    const baseMetrics = {
      projectGscPropertyId: propertyId,
      date: "2026-06-03",
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 4,
    };

    await db.insert(gscDaily).values(baseMetrics);
    await db.insert(gscDailyQuery).values({
      ...baseMetrics,
      query: "example",
    });
    await db.insert(gscDailyPage).values({
      ...baseMetrics,
      pageUrl: "https://example.com/",
    });
    await db.insert(gscDailyQueryPage).values({
      ...baseMetrics,
      query: "example",
      pageUrl: "https://example.com/",
    });
    await db.insert(gscDailyCountry).values({
      ...baseMetrics,
      country: "deu",
    });
    await db.insert(gscDailyQueryCountry).values({
      ...baseMetrics,
      query: "example",
      country: "deu",
    });
    await db.insert(gscDailyPageCountry).values({
      ...baseMetrics,
      pageUrl: "https://example.com/",
      country: "deu",
    });

    await db.insert(syncEvents).values({
      cuid: "test-project-gsc-sync-event-complete-without-job",
      projectId,
      projectGscPropertyId: propertyId,
      type: "gsc-backfill-complete",
      title: "Backfill daily_page_country abgeschlossen",
      detail: "1 Zeilen",
      metadata: {
        level: "daily_page_country",
        total_rows_written: 1,
      },
      createdAt: new Date("2026-06-03T18:00:00.000Z"),
    });

    const result = await getProjectGscSyncOverview({
      projectCuid,
      userId: testUserId,
      quotaStatusForEmail: async () => ({
        allowed: true,
        remaining: 997,
        resetAt: 1_800_000_000,
      }),
    });

    expect(result.backfill.status).toBe("completed");
    expect(result.backfill.levels).toHaveLength(7);
    expect(result.backfill.levels).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "daily_page_country",
          status: "completed",
          rowsSynced: 1,
        }),
      ]),
    );
    expect(
      result.backfill.levels.every((level) => level.status === "completed"),
    ).toBe(true);
  });

  it("surfaces active incremental sync jobs in the overview status", async () => {
    await db.insert(gscDaily).values({
      projectGscPropertyId: propertyId,
      date: "2026-06-24",
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 3,
    });
    await db.insert(syncJobs).values({
      cuid: "test-project-gsc-sync-incremental-running",
      projectId,
      projectGscPropertyId: propertyId,
      kind: "gsc-incremental",
      status: "running",
      payload: { windowDays: 5, percentComplete: 42 },
      startedAt: new Date("2026-06-25T10:00:00.000Z"),
    });

    const result = await getProjectGscSyncOverview({
      projectCuid,
      userId: testUserId,
      quotaStatusForEmail: async () => ({
        allowed: true,
        remaining: 997,
        resetAt: 1_800_000_000,
      }),
    });

    expect(result.backfill).toEqual(
      expect.objectContaining({
        status: "running",
        currentTask: "GSC Incremental Sync",
        currentLevel: null,
        percentComplete: 42,
      }),
    );
  });

  it("updates only the latest durable sync job for a property and kind", async () => {
    const inserted = await db
      .insert(syncJobs)
      .values([
        {
          cuid: "test-project-gsc-sync-incremental-old",
          projectId,
          projectGscPropertyId: propertyId,
          kind: "gsc-incremental",
          status: "queued",
        },
        {
          cuid: "test-project-gsc-sync-incremental-new",
          projectId,
          projectGscPropertyId: propertyId,
          kind: "gsc-incremental",
          status: "queued",
        },
      ])
      .returning();

    await updateLatestProjectSyncJobStatus({
      projectGscPropertyId: propertyId,
      kind: "gsc-incremental",
      values: {
        status: "running",
        startedAt: new Date("2026-06-25T10:00:00.000Z"),
      },
    });

    const rows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(inserted[0]!.id)).toEqual(
      expect.objectContaining({ status: "queued", startedAt: null }),
    );
    expect(byId.get(inserted[1]!.id)).toEqual(
      expect.objectContaining({
        status: "running",
        startedAt: new Date("2026-06-25T10:00:00.000Z"),
      }),
    );
  });

  it("lists sync events with descending cursor pagination", async () => {
    const inserted = await db
      .insert(syncEvents)
      .values([
        {
          cuid: "test-project-gsc-sync-event-page-1",
          projectId,
          projectGscPropertyId: propertyId,
          type: "progress",
          title: "gsc-first",
          detail: "1 %",
        },
        {
          cuid: "test-project-gsc-sync-event-page-2",
          projectId,
          projectGscPropertyId: propertyId,
          type: "progress",
          title: "gsc-second",
          detail: "2 %",
        },
        {
          cuid: "test-project-gsc-sync-event-page-3",
          projectId,
          projectGscPropertyId: propertyId,
          type: "progress",
          title: "gsc-third",
          detail: "3 %",
        },
      ])
      .returning();

    const firstPage = await listProjectSyncEvents({ projectId, limit: 2 });
    expect(firstPage.items.map((event) => event.title)).toEqual([
      "gsc-third",
      "gsc-second",
    ]);
    expect(firstPage.nextCursor).toBe(inserted[1]!.id);

    const secondPage = await listProjectSyncEvents({
      projectId,
      cursor: firstPage.nextCursor,
      limit: 2,
    });
    expect(secondPage.items.map((event) => event.title)).toEqual(["gsc-first"]);
    expect(secondPage.nextCursor).toBeNull();
  });

  it("keeps non-GSC project events out of the GSC sync log and last activity", async () => {
    await db.insert(syncEvents).values([
      {
        cuid: "test-project-gsc-sync-event-gsc",
        projectId,
        projectGscPropertyId: propertyId,
        type: "progress",
        title: "gsc-incremental queued",
        detail: "0 %",
        metadata: {
          task: "gsc-incremental queued",
          percent_complete: 0,
        },
        createdAt: new Date("2026-06-25T10:00:00.000Z"),
      },
      {
        cuid: "test-project-gsc-sync-event-page-status",
        projectId,
        type: "page-status-check-complete",
        title: "page-status-check-complete",
        detail: '{"page_id":151}',
        metadata: {
          page_id: 151,
          page_url: "https://example.com/story",
          status_code: 200,
        },
        createdAt: new Date("2026-06-25T10:01:00.000Z"),
      },
    ]);

    const events = await listProjectSyncEvents({ projectId, limit: 10 });
    expect(events.items.map((event) => event.title)).toEqual([
      "gsc-incremental queued",
    ]);

    const overview = await getProjectGscSyncOverview({
      projectCuid,
      userId: testUserId,
      quotaStatusForEmail: async () => ({
        allowed: true,
        remaining: 997,
        resetAt: 1_800_000_000,
      }),
    });

    expect(overview.lastActivity).toEqual(
      expect.objectContaining({ title: "gsc-incremental queued" }),
    );
    expect(overview.events.items.map((event) => event.type)).not.toContain(
      "page-status-check-complete",
    );
  });
});
