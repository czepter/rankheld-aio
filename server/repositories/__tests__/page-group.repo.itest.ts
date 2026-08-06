import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/page-group.repo";
import {
  makeDailyPage,
  makeGscProperty,
  makePageGroup,
  makePageGroupRule,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("page-group.repo", () => {
  it("listGroupsByProject excludes another project's group", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const mine = await makePageGroup({
        projectId: projectA.id,
        name: "Landing",
      });
      await makePageGroup({ projectId: projectB.id, name: "Blog" });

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
      const groupA = await makePageGroup({
        projectId: project.id,
        name: "Landing",
      });
      const groupB = await makePageGroup({
        projectId: project.id,
        name: "Blog",
      });
      const mine = await makePageGroupRule({
        groupId: groupA.id,
        field: "url",
        mode: "contains",
        term: "/landing",
        normalizedTerm: "/landing",
      });
      await makePageGroupRule({
        groupId: groupB.id,
        field: "url",
        mode: "contains",
        term: "/blog",
        normalizedTerm: "/blog",
      });

      const rows = await repo.listRulesByGroupIds([groupA.id]);

      expect(rows.map((r) => r.id)).toEqual([mine.id]);
    });
  });

  it("canonicalPageMetricRows excludes rows outside the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/landing",
        clicks: 10,
        impressions: 100,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-06-01",
        pageUrl: "https://example.com/landing",
        clicks: 999,
        impressions: 999,
      });

      const rows = await repo.canonicalPageMetricRows(
        [property.id],
        "all",
        "2026-07-01",
        "2026-07-15",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.clicks)).toBe(10);
    });
  });

  it("canonicalPageMetricRows returns [] without querying when propertyIds is empty", async () => {
    await withCleanDb(async () => {
      const selectSpy = vi.spyOn(db, "select");

      const rows = await repo.canonicalPageMetricRows(
        [],
        "all",
        "2026-07-01",
        "2026-07-15",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });
});
