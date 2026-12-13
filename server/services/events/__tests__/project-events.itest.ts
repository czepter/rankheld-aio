import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "#server/db";
import { syncEvents } from "#server/db/schema.postgres";
import { eq } from "drizzle-orm";
import {
  createGscBackfillCompleteEvent,
  createProgressEvent,
  publishProjectEvent,
  recordProjectSyncEvent,
} from "#server/services/events/project-events";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makeProject, makeUser } from "#server/test/factories";

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
}));

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return {
      publish: mocks.publish,
    };
  }),
}));

describeIntegration("project sync events", () => {
  const testUserId = "test-user-sync-events";
  let projectId: number;

  beforeEach(async () => {
    mocks.publish.mockReset();
    await truncateAll();
    await makeUser({ id: testUserId, email: "sync-events@example.com" });
    const project = await makeProject({
      userId: testUserId,
      cuid: "test-sync-events-project",
      name: "Sync Events Project",
      rootUrl: "https://example.com",
    });
    projectId = project.id;
  });

  afterAll(async () => {
    await truncateAll();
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
      title: "Backfill Suchanfragen abgeschlossen",
      detail: "1.234 Zeilen",
    });
  });
});
