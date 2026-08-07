// This test freezes server/api/projects/[cuid]/groups/[groupId].put.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: RE-RECORDED (spec 6.3 finding 7). It was a loose
// sequence -- UPDATE name, DELETE all existing rules, INSERT the new rule set
// .onConflictDoNothing() -- where a crash after the DELETE stripped an
// EXISTING, working group of every rule. That is data loss on a routine edit,
// and freezing it was the wrong call. All three statements are one
// db.transaction() now (keyword-group.repo.ts#renameGroupAndReplaceRules).
// Nothing this file asserts changes: same rows, same body on the happy path.

import { and, eq } from "drizzle-orm";
import type { EventHandler } from "h3";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { keywordGroupRules, keywordGroups } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeKeywordQuery,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { KeywordGroupMutationResponse } from "~~/shared/types/keyword-groups";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function loadPersistedGroup(projectId: number, cuid: string) {
  const [row] = await db
    .select()
    .from(keywordGroups)
    .where(
      and(eq(keywordGroups.cuid, cuid), eq(keywordGroups.projectId, projectId)),
    )
    .limit(1);
  if (!row) return null;

  const rules = await db
    .select()
    .from(keywordGroupRules)
    .where(eq(keywordGroupRules.groupId, row.id));

  return { row, rules };
}

async function createGroup(
  handler: EventHandler,
  projectCuid: string,
  name: string,
  term: string,
) {
  return callEndpoint<KeywordGroupMutationResponse>(handler, {
    method: "POST",
    params: { cuid: projectCuid },
    body: { name, rules: [{ mode: "contains", term }] },
  });
}

// rules[].id and ruleTree[].id are derived from auto-generated row cuids
// (keyword_group_rules.cuid / the group's own cuid), which are random on
// every insert — not stable across test runs — so they must be redacted
// before snapshotting, same as the top-level group.id.
function redactRuleIds(nodes: readonly Record<string, unknown>[]): unknown[] {
  return nodes.map((node) => {
    const {
      id: _id,
      rules,
      ...rest
    } = node as {
      id: unknown;
      rules?: Record<string, unknown>[];
    };
    return {
      ...rest,
      ...(rules ? { rules: redactRuleIds(rules) } : {}),
      id: "<generated-id>",
    };
  });
}

describeIntegration(
  "PUT /api/projects/[cuid]/groups/[groupId] characterization",
  () => {
    let postHandler: typeof import("#server/api/projects/[cuid]/groups/index.post").default;
    let handler: typeof import("#server/api/projects/[cuid]/groups/[groupId].put").default;

    beforeAll(async () => {
      postHandler = (
        await import("#server/api/projects/[cuid]/groups/index.post")
      ).default;
      handler = (
        await import("#server/api/projects/[cuid]/groups/[groupId].put")
      ).default;
    });

    it("renames the group and replaces its rule set wholesale, re-matching candidates", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "gput-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "gput-project",
          });
          await makeKeywordQuery({
            projectId: project.id,
            query: "leather boots",
            normalizedQuery: "leather boots",
          });

          await mockSession(owner.id);
          const created = await createGroup(
            postHandler,
            project.cuid,
            "Footwear",
            "shoe",
          );

          const result = await callEndpoint<KeywordGroupMutationResponse>(
            handler,
            {
              method: "PUT",
              params: { cuid: project.cuid, groupId: created.group.id },
              body: {
                name: "Footwear Renamed",
                rules: [{ mode: "contains", term: "boot" }],
              },
            },
          );

          expect(result.group.name).toBe("Footwear Renamed");
          expect(result.group.matchedQueryCount).toBe(1);

          const normalized = {
            group: {
              ...result.group,
              id: "<generated-cuid>",
              rules: redactRuleIds(
                result.group.rules as unknown as Record<string, unknown>[],
              ),
              ruleTree: redactRuleIds(
                result.group.ruleTree as unknown as Record<string, unknown>[],
              ),
            },
          };
          expect(normalized).toMatchSnapshot();

          const persisted = await loadPersistedGroup(
            project.id,
            created.group.id,
          );
          expect(persisted!.row.name).toBe("Footwear Renamed");
          expect(persisted!.rules).toHaveLength(1);
          expect(JSON.parse(persisted!.rules[0]!.term)).toEqual({
            kind: "group",
            operator: "or",
            rules: [
              {
                kind: "rule",
                mode: "contains",
                term: "boot",
                normalizedTerm: "boot",
              },
            ],
          });
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for an unknown groupId", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gput-404-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gput-404-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "PUT",
            params: { cuid: project.cuid, groupId: "does-not-exist" },
            body: { name: "X", rules: [{ mode: "contains", term: "x" }] },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    // Regression test for the Task 4 adapter rewire, which validated the
    // request body BEFORE resolving the group, so an invalid body against an
    // unknown groupId returned 400 instead of 404. The group must be
    // resolved/authorized first — see resolveKeywordGroup in
    // server/services/groups/keyword-group-writes.ts.
    it("returns 404 (not 400) for an unknown groupId even when the body is also invalid", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gput-404-400-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gput-404-400-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "PUT",
            params: { cuid: project.cuid, groupId: "does-not-exist" },
            body: { name: "", rules: "not-an-array" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    // Re-recorded alongside index.post: the old isUniqueViolation missed both
    // the wrapped error's `.code` (undefined) and its `.message` ("Failed
    // query: update ..." — no "unique" text). The shared one walks the cause
    // chain, so renaming into a taken name answers 409. The rename is still
    // not applied either way.
    it("answers 409 on a duplicate name, leaving the rename unapplied", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gput-dupe-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gput-dupe-project",
        });

        await mockSession(owner.id);
        await createGroup(postHandler, project.cuid, "Taken", "shoe");
        const original = await createGroup(
          postHandler,
          project.cuid,
          "Original",
          "boot",
        );

        let caught: unknown;
        try {
          await callEndpoint(handler, {
            method: "PUT",
            params: { cuid: project.cuid, groupId: original.group.id },
            body: {
              name: "Taken",
              rules: [{ mode: "contains", term: "sandal" }],
            },
          });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect((caught as { statusCode?: number }).statusCode).toBe(409);

        const persisted = await loadPersistedGroup(
          project.id,
          original.group.id,
        );
        expect(persisted!.row.name).toBe("Original");
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gput-owned-owner" });
        const intruder = await makeUser({ id: "gput-owned-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gput-owned-project",
        });

        await mockSession(owner.id);
        const created = await createGroup(
          postHandler,
          project.cuid,
          "Footwear",
          "shoe",
        );

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "PUT",
            params: { cuid: project.cuid, groupId: created.group.id },
            body: { name: "X", rules: [{ mode: "contains", term: "x" }] },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
