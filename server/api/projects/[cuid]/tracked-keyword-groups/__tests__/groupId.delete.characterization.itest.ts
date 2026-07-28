// This test freezes
// server/api/projects/[cuid]/tracked-keyword-groups/[groupId].delete.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: NOT wrapped in db.transaction(). A single DELETE
// statement (the group's rules and any tracked_keywords.group_id reference
// are cleared by the schema's own FK cascade/set-null, not application code).

import { and, eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  trackedKeywordGroupRules,
  trackedKeywordGroups,
  trackedKeywords,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeTrackedKeywordGroup,
  makeTrackedKeywordGroupRule,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "DELETE /api/projects/[cuid]/tracked-keyword-groups/[groupId] characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keyword-groups/[groupId].delete").default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/tracked-keyword-groups/[groupId].delete"
        )
      ).default;
    });

    it("deletes the group, cascades its rules, and nulls any tracked keyword's groupId", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgdel-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgdel-project",
        });
        const group = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Brand",
        });
        await makeTrackedKeywordGroupRule({
          groupId: group.id,
          mode: "contains",
          term: "nike",
          normalizedTerm: "nike",
        });
        const unit = await makeSerpKeyword({
          keyword: "nike shoes",
          normalizedKeyword: "nike shoes",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "nike shoes",
          normalizedKeyword: "nike shoes",
          groupId: group.id,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean }>(handler, {
          method: "DELETE",
          params: { cuid: project.cuid, groupId: group.cuid },
        });

        expect(result).toEqual({ ok: true });

        const [groupRow] = await db
          .select()
          .from(trackedKeywordGroups)
          .where(eq(trackedKeywordGroups.id, group.id));
        expect(groupRow).toBeUndefined();

        const rules = await db
          .select()
          .from(trackedKeywordGroupRules)
          .where(eq(trackedKeywordGroupRules.groupId, group.id));
        expect(rules).toHaveLength(0);

        // The tracked keyword itself is not deleted — only its groupId FK
        // reference is set null by the schema's onDelete: "set null".
        const [trackedRow] = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, tracked.id));
        expect(trackedRow).not.toBeUndefined();
        expect(trackedRow!.groupId).toBeNull();
      });
    });

    it("returns 404 for an unknown groupId", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgdel-404-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgdel-404-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { cuid: project.cuid, groupId: "does-not-exist" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("refuses a project owned by someone else with 404 and does not delete the group", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgdel-owned-owner" });
        const intruder = await makeUser({ id: "tkgdel-owned-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgdel-owned-project",
        });
        const group = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Brand",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { cuid: project.cuid, groupId: group.cuid },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });

        const [groupRow] = await db
          .select()
          .from(trackedKeywordGroups)
          .where(eq(trackedKeywordGroups.id, group.id));
        expect(groupRow).not.toBeUndefined();
      });
    });
  },
);
