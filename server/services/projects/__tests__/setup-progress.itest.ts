import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  gscConnections,
  projectGscProperties,
  sitemapFetchEvents,
} from "#server/db/schema.postgres";
import {
  dismissProjectSetupChecklist,
  getProjectSetupProgress,
} from "#server/services/projects/setup-progress";
import {
  makeAnnotation,
  makeGscProperty,
  makePage,
  makeProject,
  makeSerpKeyword,
  makeSyncEvent,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-07-15T12:00:00.000Z");
const DAY_MS = 86_400_000;

type Progress = Awaited<ReturnType<typeof getProjectSetupProgress>>;
const step = (progress: Progress, key: string) =>
  progress.steps.find((entry) => entry.key === key)!;

async function insertSitemapFetch(
  projectId: number,
  fetchStatus: string,
  capturedAt: Date,
) {
  await db.insert(sitemapFetchEvents).values({
    projectId,
    sitemapId: "test-sitemap",
    capturedAt,
    fetchStatus,
  });
}

async function revokeAccess(propertyId: number) {
  const [property] = await db
    .select({ connectionId: projectGscProperties.gscConnectionId })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.id, propertyId));
  await db
    .update(gscConnections)
    .set({ reauthRequiredAt: NOW })
    .where(eq(gscConnections.id, property!.connectionId!));
}

describeIntegration("getProjectSetupProgress", () => {
  it("reports a new project with all five steps open and the card visible", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(progress.steps.map((entry) => entry.state)).toEqual([
        "todo",
        "todo",
        "todo",
        "todo",
        "todo",
      ]);
      expect(progress.visible).toBe(true);
    });
  });

  it("marks step one done for a property with a healthy connection", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({ projectId: project.id, userId: user.id });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscConnected").state).toBe("done");
      expect(step(progress, "gscFirstData").state).toBe("running");
    });
  });

  it("does not count a property without a connection as connected", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({ projectId: project.id });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscConnected").state).toBe("todo");
    });
  });

  it("flags a revoked connection as attention with detail reauth", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await revokeAccess(property.id);

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscConnected")).toMatchObject({
        state: "attention",
        detail: "reauth",
      });
    });
  });

  it("marks first data done from last_sync_at even though no sync_jobs exist", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: NOW,
        lastSyncStatus: "completed",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscFirstData").state).toBe("done");
    });
  });

  it("flips first data to attention on an error event of the project's property", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeSyncEvent({
        projectId: project.id,
        projectGscPropertyId: property.id,
        type: "error",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscFirstData")).toMatchObject({
        state: "attention",
        detail: "syncError",
      });
    });
  });

  it("ignores an error event without a property (Core Web Vitals) on a fresh project", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({ projectId: project.id, userId: user.id });
      await makeSyncEvent({
        projectId: project.id,
        projectGscPropertyId: null,
        type: "error",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscFirstData").state).toBe("running");
    });
  });

  it("ignores an error event of another project's property", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const other = await makeProject({ userId: user.id });
      await makeGscProperty({ projectId: project.id, userId: user.id });
      const otherProperty = await makeGscProperty({
        projectId: other.id,
        userId: user.id,
        propertyUrl: "sc-domain:other.example",
      });
      await makeSyncEvent({
        projectId: other.id,
        projectGscPropertyId: otherProperty.id,
        type: "error",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscFirstData").state).toBe("running");
    });
  });

  it("does not count an old error once the property was replaced by another one", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const first = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeSyncEvent({
        projectId: project.id,
        projectGscPropertyId: first.id,
        type: "error",
      });
      // Reconnecting to a different property deletes the old row and inserts a
      // new one with a new id; the event's property reference is set to null.
      await db
        .delete(projectGscProperties)
        .where(eq(projectGscProperties.id, first.id));
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        propertyUrl: "sc-domain:replacement.example",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscFirstData").state).toBe("running");
    });
  });

  it("does not count a non-error event for step two", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeSyncEvent({
        projectId: project.id,
        projectGscPropertyId: property.id,
        type: "gsc-backfill-complete",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "gscFirstData").state).toBe("running");
    });
  });

  it("counts an active tracked keyword but not a paused one", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const serpKeyword = await makeSerpKeyword({
        keyword: "seo tool",
        normalizedKeyword: "seo tool",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: serpKeyword.id,
        keyword: "seo tool",
        normalizedKeyword: "seo tool",
        active: false,
      });

      const paused = await getProjectSetupProgress(user.id, project.cuid, NOW);
      expect(step(paused, "serpKeyword").state).toBe("todo");

      const second = await makeSerpKeyword({
        keyword: "seo audit",
        normalizedKeyword: "seo audit",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: second.id,
        keyword: "seo audit",
        normalizedKeyword: "seo audit",
        active: true,
      });

      const active = await getProjectSetupProgress(user.id, project.cuid, NOW);
      expect(step(active, "serpKeyword").state).toBe("done");
    });
  });

  it("counts a successful sitemap fetch inside the window", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await insertSitemapFetch(
        project.id,
        "ok",
        new Date(NOW.getTime() - 3 * DAY_MS),
      );

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "pagesDiscovered")).toMatchObject({
        state: "done",
        detail: null,
      });
    });
  });

  it("does not count a sitemap fetch that errored", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await insertSitemapFetch(
        project.id,
        "error",
        new Date(NOW.getTime() - 1 * DAY_MS),
      );

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "pagesDiscovered").state).toBe("todo");
    });
  });

  it("does not count a successful sitemap fetch from 91 days ago", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await insertSitemapFetch(
        project.id,
        "ok",
        new Date(NOW.getTime() - 91 * DAY_MS),
      );

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "pagesDiscovered").state).toBe("todo");
    });
  });

  it("accepts pages without a sitemap, with detail noSitemap", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makePage({ projectId: project.id, url: "https://example.com/a" });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "pagesDiscovered")).toMatchObject({
        state: "done",
        detail: "noSitemap",
      });
    });
  });

  it("counts a first annotation", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-01",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "firstAnnotation").state).toBe("done");
    });
  });

  it("does not count an open measure as a first annotation", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-01",
        kind: "measure",
        status: "planned",
      });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-01",
        kind: "measure",
        status: null,
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "firstAnnotation").state).toBe("todo");
    });
  });

  it("counts a done measure as a first annotation", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-01",
        kind: "measure",
        status: "done",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(step(progress, "firstAnnotation").state).toBe("done");
    });
  });

  it("hides the card when everything is done", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: NOW,
        lastSyncStatus: "completed",
      });
      const serpKeyword = await makeSerpKeyword({
        keyword: "seo tool",
        normalizedKeyword: "seo tool",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: serpKeyword.id,
        keyword: "seo tool",
        normalizedKeyword: "seo tool",
      });
      await insertSitemapFetch(project.id, "ok", NOW);
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-01",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(progress.doneCount).toBe(5);
      expect(progress.visible).toBe(false);
    });
  });

  it("answers 404 for another user's project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      const project = await makeProject({ userId: owner.id });

      await expect(
        getProjectSetupProgress(intruder.id, project.cuid, NOW),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        dismissProjectSetupChecklist(intruder.id, project.cuid, NOW),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});

describeIntegration("dismissProjectSetupChecklist", () => {
  it("hides the card for this project only", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const first = await makeProject({ userId: user.id });
      const second = await makeProject({ userId: user.id });

      const dismissed = await dismissProjectSetupChecklist(
        user.id,
        first.cuid,
        NOW,
      );
      expect(dismissed.visible).toBe(false);

      expect(
        (await getProjectSetupProgress(user.id, first.cuid, NOW)).visible,
      ).toBe(false);
      expect(
        (await getProjectSetupProgress(user.id, second.cuid, NOW)).visible,
      ).toBe(true);
    });
  });

  it("keeps the card hidden when later only an optional step is missing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await dismissProjectSetupChecklist(user.id, project.cuid, NOW);
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: NOW,
        lastSyncStatus: "completed",
      });

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(progress.visible).toBe(false);
      expect(progress.dismissalStale).toBe(true);
    });
  });

  it("brings the card back when a required step stops working after dismissal", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncAt: NOW,
        lastSyncStatus: "completed",
      });
      await dismissProjectSetupChecklist(user.id, project.cuid, NOW);
      await revokeAccess(property.id);

      const progress = await getProjectSetupProgress(
        user.id,
        project.cuid,
        NOW,
      );

      expect(progress.visible).toBe(true);
    });
  });
});
