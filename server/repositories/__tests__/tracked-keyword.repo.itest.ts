import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { trackedKeywords } from "#server/db/schema.postgres";
import * as repo from "#server/repositories/tracked-keyword.repo";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("tracked-keyword.repo", () => {
  it("findByProjectAndCuid excludes another project's tracked keyword", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const unit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });
      await makeTrackedKeyword({
        projectId: projectB.id,
        serpKeywordId: unit.id,
        keyword: "shoes",
        normalizedKeyword: "shoes",
        cuid: "shared-cuid",
      });

      const row = await repo.findByProjectAndCuid(projectA.id, "shared-cuid");

      expect(row).toBeUndefined();
    });
  });

  it("listActiveSerpKeywordIdsByProject excludes an inactive tracked keyword", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const activeUnit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });
      const inactiveUnit = await makeSerpKeyword({
        keyword: "boots",
        normalizedKeyword: "boots",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: activeUnit.id,
        keyword: "shoes",
        normalizedKeyword: "shoes",
        active: true,
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: inactiveUnit.id,
        keyword: "boots",
        normalizedKeyword: "boots",
        active: false,
      });

      const rows = await repo.listActiveSerpKeywordIdsByProject(project.id);

      expect(rows.map((r) => r.serpKeywordId)).toEqual([activeUnit.id]);
    });
  });

  it("update no-ops without querying when patch is empty", async () => {
    await withCleanDb(async () => {
      const updateSpy = vi.spyOn(db, "update");

      await repo.update(1, {});

      expect(updateSpy).not.toHaveBeenCalled();
      updateSpy.mockRestore();
    });
  });

  it("insertIgnoringDuplicate no-ops on an existing (projectId, serpKeywordId) pair", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const unit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });

      const inserted = await repo.insertIgnoringDuplicate({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });

      expect(inserted).toBeUndefined();
    });
  });

  describe("activated_at", () => {
    const LONG_AGO = new Date("2026-08-01T00:00:00Z");

    // A test may set up two trackings; each needs its own serp unit, because
    // the unit (keyword, location, language, device) is unique.
    async function setup(active: boolean, keyword = "shoes") {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const unit = await makeSerpKeyword({
        keyword,
        normalizedKeyword: keyword,
      });
      const tracked = await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword,
        normalizedKeyword: keyword,
        active,
        activatedAt: LONG_AGO,
      });
      const read = async () => {
        const [row] = await db
          .select({ activatedAt: trackedKeywords.activatedAt })
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, tracked.id));
        return row!.activatedAt;
      };
      return { tracked, read };
    }

    it("update stamps now when a paused tracking is activated", async () => {
      await withCleanDb(async () => {
        const { tracked, read } = await setup(false);

        await repo.update(tracked.id, { active: true });

        expect((await read()).getTime()).toBeGreaterThan(LONG_AGO.getTime());
      });
    });

    it("update keeps the stamp when an active tracking is activated again", async () => {
      await withCleanDb(async () => {
        const { tracked, read } = await setup(true);

        await repo.update(tracked.id, { active: true });

        expect((await read()).getTime()).toBe(LONG_AGO.getTime());
      });
    });

    it("update keeps the stamp when a tracking is paused or another field changes", async () => {
      await withCleanDb(async () => {
        const { tracked, read } = await setup(true);

        await repo.update(tracked.id, { active: false });
        expect((await read()).getTime()).toBe(LONG_AGO.getTime());

        await repo.update(tracked.id, { fetchFrequency: "high" });
        expect((await read()).getTime()).toBe(LONG_AGO.getTime());
      });
    });

    it("updateReturningIdAndSerpKeywordId stamps like update", async () => {
      await withCleanDb(async () => {
        const paused = await setup(false);
        await repo.updateReturningIdAndSerpKeywordId(paused.tracked.id, {
          active: true,
        });
        expect((await paused.read()).getTime()).toBeGreaterThan(
          LONG_AGO.getTime(),
        );

        const active = await setup(true, "boots-active");
        await repo.updateReturningIdAndSerpKeywordId(active.tracked.id, {
          active: true,
        });
        expect((await active.read()).getTime()).toBe(LONG_AGO.getTime());
      });
    });

    it("a new tracking takes the column default, now", async () => {
      await withCleanDb(async () => {
        const user = await makeUser();
        const project = await makeProject({ userId: user.id });
        const unit = await makeSerpKeyword({
          keyword: "boots",
          normalizedKeyword: "boots",
        });
        const before = Date.now();
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "boots",
          normalizedKeyword: "boots",
        });
        const [row] = await db
          .select({ activatedAt: trackedKeywords.activatedAt })
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, tracked.id));
        expect(row!.activatedAt.getTime()).toBeGreaterThanOrEqual(
          before - 5_000,
        );
      });
    });
  });
});
