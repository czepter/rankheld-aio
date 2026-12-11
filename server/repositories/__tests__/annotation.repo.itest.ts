import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/annotation.repo";
import {
  makeAnnotation,
  makeAnnotationKeywordLink,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("annotation.repo", () => {
  it("listByProject excludes another project's annotations", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });

      const mine = await makeAnnotation({
        projectId: projectA.id,
        userId: user.id,
        date: "2026-07-10",
      });
      await makeAnnotation({
        projectId: projectB.id,
        userId: user.id,
        date: "2026-07-10",
      });

      const rows = await repo.listByProject(projectA.id);

      expect(rows.map((r) => r.id)).toEqual([mine.id]);
    });
  });

  it("listByProject returns [] without querying when annotationIds is an empty array", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-10",
      });

      const selectSpy = vi.spyOn(db, "select");

      const rows = await repo.listByProject(project.id, { annotationIds: [] });

      expect(rows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });

  it("listByProject bounds by an inclusive date range", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const inside = await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-10",
      });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-09",
      });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-11",
      });

      const rows = await repo.listByProject(project.id, {
        startDate: "2026-07-10",
        endDate: "2026-07-10",
      });

      expect(rows.map((r) => r.id)).toEqual([inside.id]);
    });
  });

  it("listKeywordLinksByAnnotationIds and listPageLinksByAnnotationIds return [] without querying on an empty id list", async () => {
    await withCleanDb(async () => {
      const selectSpy = vi.spyOn(db, "select");

      const keywordRows = await repo.listKeywordLinksByAnnotationIds([]);
      const pageRows = await repo.listPageLinksByAnnotationIds([]);

      expect(keywordRows).toEqual([]);
      expect(pageRows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });

  it("insert + insertKeywordLinksIgnoringDuplicates + insertPageLinksIgnoringDuplicates persist all three tables and read back the links", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const annotation = await repo.insert({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-10",
        note: "launch",
        updatedAt: new Date("2026-07-10T00:00:00.000Z"),
      });

      await repo.insertKeywordLinksIgnoringDuplicates(annotation.id, [
        "keyword one",
        "keyword two",
      ]);
      await repo.insertPageLinksIgnoringDuplicates(annotation.id, [
        "/page-one",
      ]);

      const [persisted] = await repo.listByProject(project.id);
      expect(persisted!.id).toBe(annotation.id);

      const keywordLinks = await repo.listKeywordLinksByAnnotationIds([
        annotation.id,
      ]);
      const pageLinks = await repo.listPageLinksByAnnotationIds([
        annotation.id,
      ]);

      expect(keywordLinks.map((r) => r.keyword).sort()).toEqual([
        "keyword one",
        "keyword two",
      ]);
      expect(pageLinks.map((r) => r.page)).toEqual(["/page-one"]);
    });
  });

  it("insertKeywordLinksIgnoringDuplicates silently drops a duplicate (annotationId, keyword) pair", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const annotation = await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-10",
      });
      await makeAnnotationKeywordLink({
        annotationId: annotation.id,
        keyword: "dup",
      });

      await expect(
        repo.insertKeywordLinksIgnoringDuplicates(annotation.id, ["dup"]),
      ).resolves.toBeUndefined();

      const links = await repo.listKeywordLinksByAnnotationIds([annotation.id]);
      expect(links).toHaveLength(1);
    });
  });

  it("insertKeywordLinks (plain, MCP shape) throws on a duplicate (annotationId, keyword) pair", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const annotation = await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-10",
      });
      await makeAnnotationKeywordLink({
        annotationId: annotation.id,
        keyword: "dup",
      });

      await expect(
        repo.insertKeywordLinks(annotation.id, ["dup"]),
      ).rejects.toBeTruthy();
    });
  });

  it("updateByCuidProjectUser returns undefined when the cuid belongs to another project", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const annotation = await makeAnnotation({
        projectId: projectA.id,
        userId: user.id,
        date: "2026-07-10",
      });

      const result = await repo.updateByCuidProjectUser({
        cuid: annotation.cuid,
        projectId: projectB.id,
        userId: user.id,
        date: "2026-07-11",
        note: "updated",
        updatedAt: new Date("2026-07-11T00:00:00.000Z"),
      });

      expect(result).toBeUndefined();
    });
  });

  it("updateByCuidAndUser stamps updatedAt itself, even when the patch does not mention it", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const seededAt = new Date("2026-07-10T00:00:00.000Z");
      const annotation = await repo.insert({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-10",
        note: "launch",
        updatedAt: seededAt,
      });

      // The patch carries no updatedAt on purpose: the MCP update path
      // (server/services/annotations/mcp.ts) used to build `sql`now()`` into
      // it, which was the last drizzle-orm import in server/services. The
      // stamp moved into the repository, so the bump has to happen here or
      // nowhere — and the MCP characterization snapshots normalize updatedAt
      // to "<updated-date>", so they cannot catch its loss.
      const updated = await repo.updateByCuidAndUser({
        cuid: annotation.cuid,
        userId: user.id,
        projectId: project.id,
        patch: { note: "relaunch" },
      });

      expect(updated!.note).toBe("relaunch");
      expect(updated!.updatedAt.getTime()).toBeGreaterThan(seededAt.getTime());
    });
  });

  it("keywordDailyRowsForTargets and pageDailyRowsForTargets return [] without querying when propertyIds or targets is empty", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({ projectId: project.id, userId: user.id });

      const selectSpy = vi.spyOn(db, "select");

      const keywordRows = await repo.keywordDailyRowsForTargets(
        [],
        ["some keyword"],
        "2026-07-01",
        "2026-07-31",
      );
      const pageRows = await repo.pageDailyRowsForTargets(
        [1],
        [],
        "2026-07-01",
        "2026-07-31",
      );

      expect(keywordRows).toEqual([]);
      expect(pageRows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });
});
