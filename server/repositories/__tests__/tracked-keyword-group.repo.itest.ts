import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/tracked-keyword-group.repo";
import {
  makeProject,
  makeTrackedKeywordGroup,
  makeTrackedKeywordGroupRule,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("tracked-keyword-group.repo", () => {
  it("listByProject excludes another project's group", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const mine = await makeTrackedKeywordGroup({
        projectId: projectA.id,
        name: "Shoes",
      });
      await makeTrackedKeywordGroup({ projectId: projectB.id, name: "Boots" });

      const rows = await repo.listByProject(projectA.id);

      expect(rows.map((r) => r.id)).toEqual([mine.id]);
    });
  });

  it("findByProjectAndCuid returns undefined for another project's group", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      await makeTrackedKeywordGroup({
        projectId: projectB.id,
        name: "Boots",
        cuid: "shared",
      });

      const row = await repo.findByProjectAndCuid(projectA.id, "shared");

      expect(row).toBeUndefined();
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
      const groupA = await makeTrackedKeywordGroup({
        projectId: project.id,
        name: "Shoes",
      });
      const groupB = await makeTrackedKeywordGroup({
        projectId: project.id,
        name: "Boots",
      });
      const mine = await makeTrackedKeywordGroupRule({
        groupId: groupA.id,
        mode: "contains",
        term: "shoe",
        normalizedTerm: "shoe",
      });
      await makeTrackedKeywordGroupRule({
        groupId: groupB.id,
        mode: "contains",
        term: "boot",
        normalizedTerm: "boot",
      });

      const rows = await repo.listRulesByGroupIds([groupA.id]);

      expect(rows.map((r) => r.id)).toEqual([mine.id]);
    });
  });

  /**
   * Spec 6.3 finding 7. This is the case the non-transactional version lost
   * data on, and it needs a real database: `renameGroupAndReplaceRules`
   * deletes every existing rule and then inserts the new set, so a failing
   * INSERT used to leave an existing, working group matching nothing at all.
   * The rule below violates `term NOT NULL`, which Postgres rejects only at
   * the INSERT — after the DELETE has already run.
   */
  it("renameGroupAndReplaceRules keeps the old rules when the new ones fail to insert", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const group = await makeTrackedKeywordGroup({
        projectId: project.id,
        name: "Shoes",
      });
      const existing = await makeTrackedKeywordGroupRule({
        groupId: group.id,
        mode: "contains",
        term: "shoe",
        normalizedTerm: "shoe",
      });

      await expect(
        repo.renameGroupAndReplaceRules(group.id, "Boots", [
          {
            mode: "contains",
            term: null as unknown as string,
            normalizedTerm: "boot",
          },
        ]),
      ).rejects.toThrow();

      const rules = await repo.listRulesByGroupIds([group.id]);
      expect(rules.map((r) => r.id)).toEqual([existing.id]);

      // The rename is part of the same unit, so it rolls back too.
      const reloaded = await repo.findByProjectAndCuid(project.id, group.cuid);
      expect(reloaded?.name).toBe("Shoes");
    });
  });
});
