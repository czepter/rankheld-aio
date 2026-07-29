// This test freezes
// server/api/projects/[cuid]/tracked-keyword-groups/[groupId].patch.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: RE-RECORDED (spec 6.3 finding 7). It was three loose
// statements -- UPDATE name, DELETE all existing rules, INSERT the new rule
// set .onConflictDoNothing() -- where a crash after the DELETE stripped an
// EXISTING, working group of every rule. All three are one db.transaction()
// now (tracked-keyword-group.repo.ts#renameGroupAndReplaceRules). Nothing
// this file asserts changes: same rows, same body on the happy path.

import { and, eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  trackedKeywordGroupRules,
  trackedKeywordGroups,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeProject,
  makeTrackedKeywordGroup,
  makeTrackedKeywordGroupRule,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function loadPersistedGroup(projectId: number, cuid: string) {
  const [row] = await db
    .select()
    .from(trackedKeywordGroups)
    .where(
      and(
        eq(trackedKeywordGroups.cuid, cuid),
        eq(trackedKeywordGroups.projectId, projectId),
      ),
    )
    .limit(1);
  if (!row) return null;

  const rules = await db
    .select()
    .from(trackedKeywordGroupRules)
    .where(eq(trackedKeywordGroupRules.groupId, row.id));

  return { row, rules };
}

describeIntegration(
  "PATCH /api/projects/[cuid]/tracked-keyword-groups/[groupId] characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keyword-groups/[groupId].patch").default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/tracked-keyword-groups/[groupId].patch"
        )
      ).default;
    });

    it("renames the group and replaces its rule set wholesale", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "tkgpatch-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "tkgpatch-project",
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

          await mockSession(owner.id);
          const result = await callEndpoint<{ ok: boolean }>(handler, {
            method: "PATCH",
            params: { cuid: project.cuid, groupId: group.cuid },
            body: {
              name: "Brand Renamed",
              rules: [{ mode: "exact", term: "adidas" }],
            },
          });

          expect(result).toMatchSnapshot();

          const persisted = await loadPersistedGroup(project.id, group.cuid);
          expect(persisted!.row.name).toBe("Brand Renamed");
          // Old "nike" rule was replaced wholesale, not merged. Rules persist
          // as a single serialized-expression row (mode "expr"), not one row
          // per input rule.
          expect(persisted!.rules).toHaveLength(1);
          expect(persisted!.rules[0]!.mode).toBe("expr");
          expect(JSON.parse(persisted!.rules[0]!.term)).toEqual({
            kind: "group",
            operator: "or",
            rules: [
              {
                kind: "rule",
                mode: "exact",
                term: "adidas",
                normalizedTerm: "adidas",
              },
            ],
          });
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for an unknown groupId and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgpatch-404-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgpatch-404-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid, groupId: "does-not-exist" },
            body: { name: "X", rules: [{ mode: "contains", term: "x" }] },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    // Regression test for the Task 4/5 adapter rewire, which validated the
    // request body BEFORE resolving the group, so an invalid body against an
    // unknown groupId returned 400 instead of 404. The group must be
    // resolved/authorized first — see resolveTrackedKeywordGroup in
    // server/services/serp/group-writes.ts.
    it("returns 404 (not 400) for an unknown groupId even when the body is also invalid", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgpatch-404-400-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgpatch-404-400-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid, groupId: "does-not-exist" },
            body: { name: "", rules: "not-an-array" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    // Same dead-catch finding as index.post: `error.code` is undefined on the
    // wrapped DrizzleQueryError (the real 23505 is on `error.cause.code`), so
    // renaming into a taken name throws the raw update error uncaught
    // instead of a 409.
    it("on a duplicate name, throws the raw (unhandled) update error instead of a 409, leaving the rename unapplied", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgpatch-dupe-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgpatch-dupe-project",
        });
        await makeTrackedKeywordGroup({ projectId: project.id, name: "Taken" });
        const group = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Original",
        });
        await makeTrackedKeywordGroupRule({
          groupId: group.id,
          mode: "contains",
          term: "keepme",
          normalizedTerm: "keepme",
        });

        await mockSession(owner.id);
        let caught: unknown;
        try {
          await callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid, groupId: group.cuid },
            body: { name: "Taken", rules: [{ mode: "contains", term: "new" }] },
          });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect((caught as { statusCode?: number }).statusCode).toBeUndefined();
        expect((caught as { cause?: { code?: string } }).cause?.code).toBe(
          "23505",
        );

        const persisted = await loadPersistedGroup(project.id, group.cuid);
        expect(persisted!.row.name).toBe("Original");
        // Rules untouched — the rename aborted before the delete/insert pair.
        expect(persisted!.rules).toHaveLength(1);
        expect(persisted!.rules[0]).toMatchObject({ term: "keepme" });
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgpatch-owned-owner" });
        const intruder = await makeUser({ id: "tkgpatch-owned-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgpatch-owned-project",
        });
        const group = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Brand",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid, groupId: group.cuid },
            body: { name: "X", rules: [{ mode: "contains", term: "x" }] },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
