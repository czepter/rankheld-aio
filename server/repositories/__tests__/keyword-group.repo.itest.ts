import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/keyword-group.repo";
import {
  makeDailyQuery,
  makeDailyQueryPage,
  makeGscProperty,
  makeKeywordGroup,
  makeKeywordGroupRule,
  makeKeywordQuery,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("keyword-group.repo", () => {
  it("listGroupsByProject excludes another project's group", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const mine = await makeKeywordGroup({
        projectId: projectA.id,
        name: "Shoes",
      });
      await makeKeywordGroup({ projectId: projectB.id, name: "Boots" });

      const rows = await repo.listGroupsByProject(projectA.id);

      expect(rows.map((r) => r.id)).toEqual([mine.id]);
    });
  });

  it("listRulesByGroupIds returns [] without querying when groupIds is empty", async () => {
    await withCleanDb(async () => {
      const selectSpy = vi.spyOn(db, "select");

      const rows = await repo.listRulesByGroupIds([]);

      expect(rows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });

  it("listRulesByGroupIds excludes another group's rules", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const groupA = await makeKeywordGroup({
        projectId: project.id,
        name: "Shoes",
      });
      const groupB = await makeKeywordGroup({
        projectId: project.id,
        name: "Boots",
      });
      const mine = await makeKeywordGroupRule({
        groupId: groupA.id,
        mode: "contains",
        term: "shoe",
        normalizedTerm: "shoe",
      });
      await makeKeywordGroupRule({
        groupId: groupB.id,
        mode: "contains",
        term: "boot",
        normalizedTerm: "boot",
      });

      const rows = await repo.listRulesByGroupIds([groupA.id]);

      expect(rows.map((r) => r.id)).toEqual([mine.id]);
    });
  });

  it("queryMetricsByQueries excludes rows outside the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-10",
        query: "shoes",
        clicks: 5,
        impressions: 10,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-06-01",
        query: "shoes",
        clicks: 99,
        impressions: 99,
      });

      const rows = await repo.queryMetricsByQueries(
        [property.id],
        "all",
        "2026-07-01",
        "2026-07-15",
        ["shoes"],
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.clicks)).toBe(5);
    });
  });

  it("queryMetricsByQueries returns [] without querying when queries is empty", async () => {
    await withCleanDb(async () => {
      const rows = await repo.queryMetricsByQueries(
        [1],
        "all",
        "2026-07-01",
        "2026-07-15",
        [],
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows).toEqual([]);
    });
  });

  it("listQueryCandidatesByProject excludes another project's query", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      await makeKeywordQuery({
        projectId: projectA.id,
        query: "shoes",
        normalizedQuery: "shoes",
      });
      await makeKeywordQuery({
        projectId: projectB.id,
        query: "boots",
        normalizedQuery: "boots",
      });

      const rows = await repo.listQueryCandidatesByProject(projectA.id);

      expect(rows.map((r) => r.query)).toEqual(["shoes"]);
    });
  });

  it("historicalPageRowsByQueries excludes beforeDate itself (exclusive upper bound)", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQueryPage({
        propertyId: property.id,
        date: "2026-07-15",
        query: "shoes",
        pageUrl: "https://example.com/in-window",
        clicks: 3,
        impressions: 7,
      });
      await makeDailyQueryPage({
        propertyId: property.id,
        date: "2026-07-20",
        query: "shoes",
        pageUrl: "https://example.com/on-before-date",
        clicks: 99,
        impressions: 99,
      });

      const rows = await repo.historicalPageRowsByQueries(
        [property.id],
        "2026-07-01",
        "2026-07-20",
        ["shoes"],
      );

      expect(rows.map((r) => r.pageUrl)).toEqual([
        "https://example.com/in-window",
      ]);
    });
  });
});
