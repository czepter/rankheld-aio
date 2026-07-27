import { expect, it } from "vitest";

import * as repo from "#server/repositories/sync-event.repo";
import { makeProject, makeSyncEvent, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("sync-event.repo", () => {
  it("listByProjectPaged excludes another project's events", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });

      const mine = await makeSyncEvent({ projectId: projectA.id });
      await makeSyncEvent({ projectId: projectB.id });

      const rows = await repo.listByProjectPaged(projectA.id, { limit: 10 });

      expect(rows.map((r) => r.id)).toEqual([mine.id]);
    });
  });

  it("listByProjectPaged orders newest-id-first and respects limit", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await makeSyncEvent({ projectId: project.id });
      const second = await makeSyncEvent({ projectId: project.id });
      const third = await makeSyncEvent({ projectId: project.id });

      const rows = await repo.listByProjectPaged(project.id, { limit: 2 });

      // Newest first, so the first page is the two highest ids — not the two
      // oldest. See the cursor note on the test below: this ordering combined
      // with a greater-than cursor is the pre-existing paging defect this
      // repository reproduces deliberately.
      expect(rows.map((r) => r.id)).toEqual([third.id, second.id]);
      expect(rows).toHaveLength(2);
    });
  });

  it("listByProjectPaged with a cursorId only returns events with a strictly smaller id", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const first = await makeSyncEvent({ projectId: project.id });
      const second = await makeSyncEvent({ projectId: project.id });

      // The listing is newest-first, so paging forward means descending ids:
      // a cursor on the newest row must yield the OLDER one. Filtering for a
      // greater id — as this repository originally did — returned the same
      // page forever, which is why that behavior was fixed rather than frozen.
      const rows = await repo.listByProjectPaged(project.id, {
        cursorId: second.id,
        limit: 10,
      });

      expect(rows.map((r) => r.id)).toEqual([first.id]);
    });
  });

  it("listByProjectPaged returns [] for a project with no sync events", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const rows = await repo.listByProjectPaged(project.id, { limit: 10 });

      expect(rows).toEqual([]);
    });
  });
});
