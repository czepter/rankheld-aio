import { expect, it } from "vitest";

import {
  getProjectSyncStatus,
  getProjectSyncStatuses,
} from "#server/services/projects/sync-status";
import {
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-07-15T12:00:00.000Z");

describeIntegration("getProjectSyncStatus", () => {
  it("reports nulls for a project with no GSC property", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status).toEqual({
        projectId: project.id,
        gscProperty: null,
        syncStatus: null,
        latestSyncAt: null,
      });
    });
  });

  it("reports not-started for an attached property that never synced", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        propertyUrl: "sc-domain:example.com",
        lastSyncAt: null,
        lastSyncStatus: null,
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.syncStatus).toBe("not-started");
      expect(status.gscProperty).toBe("sc-domain:example.com");
      expect(status.latestSyncAt).toBeNull();
    });
  });

  it("passes through the property's own sync status", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncStatus: "completed",
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.syncStatus).toBe("completed");
    });
  });

  it("takes the newest of the property stamp and the fetched GSC row", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      const laterFetch = new Date("2026-07-14T09:00:00.000Z");
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-13",
        fetchedAt: laterFetch,
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.latestSyncAt?.toISOString()).toBe(laterFetch.toISOString());
    });
  });

  it("ignores gsc_daily rows far outside any plausible window", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      // 2026-05-01 is far outside the 30 days before NOW, so its very recent
      // fetchedAt must not count.
      await makeDaily({
        propertyId: property.id,
        date: "2026-05-01",
        fetchedAt: new Date("2026-07-15T11:00:00.000Z"),
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.latestSyncAt?.toISOString()).toBe(
        "2026-07-14T03:00:00.000Z",
      );
    });
  });

  it("honors the injected `now` for the 30-day window, not the wall clock", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: new Date("2026-06-16T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      // 2026-06-20 is deliberately chosen to disagree between the injected
      // window and the real wall-clock window: with NOW = 2026-07-15, the
      // injected 30-day cutoff is 2026-06-15, so this row is INSIDE it. But
      // relative to the real "today" (well past 2026-07-20 by the time this
      // suite runs), the real 30-day cutoff is already past 2026-06-20, so
      // this row would be OUTSIDE a window computed from `new Date()`. If the
      // service ever stops honoring its `now` parameter, this row silently
      // drops out and the assertion below fails. Do not "simplify" this back
      // to a date far in the past — that would no longer discriminate.
      const newerFetch = new Date("2026-06-21T09:00:00.000Z");
      await makeDaily({
        propertyId: property.id,
        date: "2026-06-20",
        fetchedAt: newerFetch,
      });

      const status = await getProjectSyncStatus(project.id, NOW);
      expect(status.latestSyncAt?.toISOString()).toBe(
        newerFetch.toISOString(),
      );
    });
  });

  it("returns an empty map for no project ids", async () => {
    const statuses = await getProjectSyncStatuses([], NOW);
    expect(statuses.size).toBe(0);
  });
});
