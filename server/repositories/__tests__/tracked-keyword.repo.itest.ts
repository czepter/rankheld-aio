import { expect, it, vi } from "vitest";

import { db } from "#server/db";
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
});
