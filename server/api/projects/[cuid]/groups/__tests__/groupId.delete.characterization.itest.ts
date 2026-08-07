// This test freezes server/api/projects/[cuid]/groups/[groupId].delete.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: a single DELETE statement (the code comment notes the
// FK ON DELETE cascade removes the group's rules — no application-level
// cascade).

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { keywordGroupRules, keywordGroups } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { KeywordGroupMutationResponse } from "~~/shared/types/keyword-groups";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "DELETE /api/projects/[cuid]/groups/[groupId] characterization",
  () => {
    let postHandler: typeof import("#server/api/projects/[cuid]/groups/index.post").default;
    let handler: typeof import("#server/api/projects/[cuid]/groups/[groupId].delete").default;

    beforeAll(async () => {
      postHandler = (
        await import("#server/api/projects/[cuid]/groups/index.post")
      ).default;
      handler = (
        await import("#server/api/projects/[cuid]/groups/[groupId].delete")
      ).default;
    });

    it("deletes the group and cascades its rules", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gdel-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gdel-project",
        });

        await mockSession(owner.id);
        const created = await callEndpoint<KeywordGroupMutationResponse>(
          postHandler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "Footwear",
              rules: [{ mode: "contains", term: "shoe" }],
            },
          },
        );

        const [groupRowBefore] = await db
          .select()
          .from(keywordGroups)
          .where(eq(keywordGroups.cuid, created.group.id));
        const groupId = groupRowBefore!.id;

        const result = await callEndpoint<{ ok: boolean }>(handler, {
          method: "DELETE",
          params: { cuid: project.cuid, groupId: created.group.id },
        });

        expect(result).toEqual({ ok: true });

        const [groupRow] = await db
          .select()
          .from(keywordGroups)
          .where(eq(keywordGroups.id, groupId));
        expect(groupRow).toBeUndefined();

        const rules = await db
          .select()
          .from(keywordGroupRules)
          .where(eq(keywordGroupRules.groupId, groupId));
        expect(rules).toHaveLength(0);
      });
    });

    it("returns 404 for an unknown groupId", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gdel-404-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gdel-404-project",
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
        const owner = await makeUser({ id: "gdel-owned-owner" });
        const intruder = await makeUser({ id: "gdel-owned-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gdel-owned-project",
        });

        await mockSession(owner.id);
        const created = await callEndpoint<KeywordGroupMutationResponse>(
          postHandler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "Footwear",
              rules: [{ mode: "contains", term: "shoe" }],
            },
          },
        );

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { cuid: project.cuid, groupId: created.group.id },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });

        const [groupRow] = await db
          .select()
          .from(keywordGroups)
          .where(eq(keywordGroups.cuid, created.group.id));
        expect(groupRow).not.toBeUndefined();
      });
    });
  },
);
