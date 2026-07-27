// This test freezes
// server/api/projects/[cuid]/page-groups/[groupId].delete.ts's current
// response contract and persisted-row shape exactly as it behaves today,
// bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: a single DELETE statement — the FK ON DELETE cascade
// removes the group's rules, not application code.

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { pageGroupRules, pageGroups } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { PageGroupMutationResponse } from "~~/shared/types/page-groups";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "DELETE /api/projects/[cuid]/page-groups/[groupId] characterization",
  () => {
    let postHandler: typeof import("#server/api/projects/[cuid]/page-groups/index.post").default;
    let handler: typeof import("#server/api/projects/[cuid]/page-groups/[groupId].delete").default;

    beforeAll(async () => {
      postHandler = (
        await import("#server/api/projects/[cuid]/page-groups/index.post")
      ).default;
      handler = (
        await import("#server/api/projects/[cuid]/page-groups/[groupId].delete")
      ).default;
    });

    it("deletes the group and cascades its rules", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgdel-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgdel-project",
        });

        await mockSession(owner.id);
        const created = await callEndpoint<PageGroupMutationResponse>(
          postHandler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "Footwear",
              rules: [{ field: "url", mode: "contains", term: "/shoes/" }],
            },
          },
        );

        const [groupRowBefore] = await db
          .select()
          .from(pageGroups)
          .where(eq(pageGroups.cuid, created.group.id));
        const groupId = groupRowBefore!.id;

        const result = await callEndpoint<{ ok: boolean }>(handler, {
          method: "DELETE",
          params: { cuid: project.cuid, groupId: created.group.id },
        });

        expect(result).toEqual({ ok: true });

        const [groupRow] = await db
          .select()
          .from(pageGroups)
          .where(eq(pageGroups.id, groupId));
        expect(groupRow).toBeUndefined();

        const rules = await db
          .select()
          .from(pageGroupRules)
          .where(eq(pageGroupRules.groupId, groupId));
        expect(rules).toHaveLength(0);
      });
    });

    it("returns 404 for an unknown groupId", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgdel-404-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgdel-404-project",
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
        const owner = await makeUser({ id: "pgdel-owned-owner" });
        const intruder = await makeUser({ id: "pgdel-owned-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgdel-owned-project",
        });

        await mockSession(owner.id);
        const created = await callEndpoint<PageGroupMutationResponse>(
          postHandler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "Footwear",
              rules: [{ field: "url", mode: "contains", term: "/shoes/" }],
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
          .from(pageGroups)
          .where(eq(pageGroups.cuid, created.group.id));
        expect(groupRow).not.toBeUndefined();
      });
    });
  },
);
