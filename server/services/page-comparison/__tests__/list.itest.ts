import { expect, it } from "vitest";

import { makePageComparison, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { listPageComparisons } from "../list";
import { seedKeyword } from "#server/test/page-comparison-seed";

describeIntegration("listPageComparisons", () => {
  async function seedThree() {
    const seeded = await seedKeyword();
    const ids: string[] = [];
    for (const day of ["2026-07-10", "2026-07-11", "2026-07-12"]) {
      const comparison = await makePageComparison({
        projectId: seeded.project.id,
        trackedKeywordId: seeded.tracked.id,
        status: "done",
        createdAt: new Date(`${day}T10:00:00.000Z`),
      });
      ids.push(comparison.cuid);
    }
    return { ...seeded, ids };
  }

  it("lists the newest first with their pages", () =>
    withCleanDb(async () => {
      const { user, project, tracked, ids } = await seedThree();

      const result = await listPageComparisons(
        user.id,
        project.cuid,
        tracked.cuid,
        { limit: 20 },
      );

      expect(result.items.map((i) => i.id)).toEqual([ids[2], ids[1], ids[0]]);
      expect(result.items[0]?.pages.map((p) => p.slot)).toEqual([0, 1, 2]);
      expect(result.nextBefore).toBeNull();
    }));

  it("pages with the before cursor", () =>
    withCleanDb(async () => {
      const { user, project, tracked, ids } = await seedThree();

      const first = await listPageComparisons(
        user.id,
        project.cuid,
        tracked.cuid,
        { limit: 2 },
      );
      expect(first.items.map((i) => i.id)).toEqual([ids[2], ids[1]]);
      expect(first.nextBefore).toBe(ids[1]);

      const second = await listPageComparisons(
        user.id,
        project.cuid,
        tracked.cuid,
        {
          limit: 2,
          before: first.nextBefore!,
        },
      );
      expect(second.items.map((i) => i.id)).toEqual([ids[0]]);
      expect(second.nextBefore).toBeNull();
    }));

  it("answers 404 for a foreign keyword, project and cursor", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seedThree();
      const other = await seedKeyword({ keyword: "anderes keyword" });
      const stranger = await makeUser();

      await expect(
        listPageComparisons(stranger.id, project.cuid, tracked.cuid, {
          limit: 5,
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        listPageComparisons(user.id, project.cuid, other.tracked.cuid, {
          limit: 5,
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        listPageComparisons(user.id, project.cuid, tracked.cuid, {
          limit: 5,
          before: "gibt-es-nicht",
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    }));
});
