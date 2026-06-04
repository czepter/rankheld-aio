import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "#server/db";
import { projects, syncEvents, user } from "#server/db/schema.postgres";
import { eq } from "drizzle-orm";
import {
  createGscBackfillCompleteEvent,
  createProgressEvent,
  publishProjectEvent,
  recordProjectSyncEvent,
} from "#server/utils/events";

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
}));

vi.mock("ioredis", () => ({
  Redis: vi.fn(() => ({
    publish: mocks.publish,
  })),
}));

describe("project sync events", () => {
  const testUserId = "test-user-sync-events";
  let projectId: number;

  beforeEach(async () => {
    mocks.publish.mockReset();
    await db.delete(projects).where(eq(projects.userId, testUserId));
    await db.delete(user).where(eq(user.id, testUserId));
    await db.insert(user).values({
      id: testUserId,
      name: "Sync Event User",
      email: "sync-events@example.com",
      emailVerified: true,
    });
    const [project] = await db
      .insert(projects)
      .values({
        cuid: "test-sync-events-project",
        userId: testUserId,
        name: "Sync Events Project",
        rootUrl: "https://example.com",
      })
      .returning();
    projectId = project!.id;
  });

  it("records events without publishing", async () => {
    const event = createProgressEvent("gsc-backfill daily", 25, 90, "daily");

    await recordProjectSyncEvent(projectId, event);

    const rows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId,
      type: "progress",
      title: "gsc-backfill daily",
      detail: "25 %",
    });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("persists progress events before publishing them", async () => {
    const event = createProgressEvent("gsc-backfill daily", 25, 90, "daily");

    await publishProjectEvent(projectId, event);

    const rows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId,
      type: "progress",
      title: "gsc-backfill daily",
      detail: "25 %",
    });
    expect(mocks.publish).toHaveBeenCalledWith(
      `projects:${projectId}:events`,
      JSON.stringify(event),
    );
  });

  it("persists completion events with row details", async () => {
    const event = createGscBackfillCompleteEvent(2, 1234, "daily_query");

    await publishProjectEvent(projectId, event);

    const rows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));

    expect(rows[0]).toMatchObject({
      type: "gsc-backfill-complete",
      title: "Backfill daily_query abgeschlossen",
      detail: "1.234 Zeilen",
    });
  });
});
