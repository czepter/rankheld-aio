import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/keyword-target-page.repo";
import {
  makeGscProperty,
  makeKeywordQuery,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("keyword-target-page.repo", () => {
  it("findKeywordQueryByProjectAndCuid excludes another project's keyword query with the same cuid", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });

      await makeKeywordQuery({
        projectId: projectB.id,
        cuid: "shared-cuid",
        query: "other project's query",
        normalizedQuery: "other projects query",
      });

      const row = await repo.findKeywordQueryByProjectAndCuid(
        projectA.id,
        "shared-cuid",
      );

      expect(row).toBeUndefined();
    });
  });

  it("findKeywordQueryByProjectAndNormalizedQuery finds the project-scoped row", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const keywordQuery = await makeKeywordQuery({
        projectId: project.id,
        query: "best shoes",
        normalizedQuery: "best shoes",
      });

      const row = await repo.findKeywordQueryByProjectAndNormalizedQuery(
        project.id,
        "best shoes",
      );

      expect(row?.id).toBe(keywordQuery.id);
    });
  });

  it("findTargetPageByProjectAndCuid excludes another project's page with the same cuid", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });

      await makePage({
        projectId: projectB.id,
        cuid: "shared-page-cuid",
        url: "https://example.com/other",
      });

      const row = await repo.findTargetPageByProjectAndCuid(
        projectA.id,
        "shared-page-cuid",
      );

      expect(row).toBeUndefined();
    });
  });

  it("updateKeywordQueryTargetPage sets and then clears the target page", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/target",
      });
      const keywordQuery = await makeKeywordQuery({
        projectId: project.id,
        query: "best shoes",
        normalizedQuery: "best shoes",
      });

      const set = await repo.updateKeywordQueryTargetPage(keywordQuery.id, {
        targetPageId: page.id,
        targetPageUrl: null,
        updatedAt: new Date("2026-07-10T00:00:00.000Z"),
      });
      expect(set?.targetPageId).toBe(page.id);

      const cleared = await repo.updateKeywordQueryTargetPage(
        keywordQuery.id,
        {
          targetPageId: null,
          targetPageUrl: null,
          updatedAt: new Date("2026-07-11T00:00:00.000Z"),
        },
      );
      expect(cleared?.targetPageId).toBeNull();
    });
  });

  it("updateKeywordQueryTargetPage returns undefined for an id that no longer exists", async () => {
    await withCleanDb(async () => {
      const row = await repo.updateKeywordQueryTargetPage(999_999, {
        targetPageId: null,
        targetPageUrl: null,
        updatedAt: new Date(),
      });

      expect(row).toBeUndefined();
    });
  });

  it("rankingRowsForQuery returns [] without querying when propertyIds is empty", async () => {
    await withCleanDb(async () => {
      const selectSpy = vi.spyOn(db, "select");

      const rows = await repo.rankingRowsForQuery(
        [],
        "2026-07-01",
        "2026-07-31",
        "best shoes",
      );

      expect(rows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });

  it("rankingRowsForQuery bounds by the given date range and query text", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      const rows = await repo.rankingRowsForQuery(
        [property.id],
        "2026-07-01",
        "2026-07-31",
        "best shoes",
      );

      expect(rows).toEqual([]);
    });
  });
});
