// This test freezes server/api/projects/[cuid]/page-groups/[groupId].put.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: RE-RECORDED (spec 6.3 finding 7). It was a loose
// sequence -- UPDATE name, DELETE all existing rules, INSERT the new rule set
// .onConflictDoNothing() -- where a crash after the DELETE stripped an
// EXISTING, working group of every rule. All three statements are one
// db.transaction() now (page-group.repo.ts#renameGroupAndReplaceRules).
// Nothing this file asserts changes: same rows, same body on the happy path.

import { and, eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { pageGroupRules, pageGroups } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeDailyPage,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { PageGroupMutationResponse } from "~~/shared/types/page-groups";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function loadPersistedGroup(projectId: number, cuid: string) {
  const [row] = await db
    .select()
    .from(pageGroups)
    .where(and(eq(pageGroups.cuid, cuid), eq(pageGroups.projectId, projectId)))
    .limit(1);
  if (!row) return null;

  const rules = await db
    .select()
    .from(pageGroupRules)
    .where(eq(pageGroupRules.groupId, row.id));

  return { row, rules };
}

// rules[].id and ruleTree[].id are derived from auto-generated row cuids
// (page_group_rules.cuid / the group's own cuid), which are random on every
// insert — not stable across test runs — so they must be redacted before
// snapshotting, same as the top-level group.id. (bestPage.id is the page's
// own cuid, which this fixture sets explicitly, so it is left alone.)
function redactRuleIds(nodes: readonly Record<string, unknown>[]): unknown[] {
  return nodes.map((node) => {
    const { id: _id, rules, ...rest } = node as {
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
  "PUT /api/projects/[cuid]/page-groups/[groupId] characterization",
  () => {
    let postHandler: typeof import("#server/api/projects/[cuid]/page-groups/index.post").default;
    let handler: typeof import("#server/api/projects/[cuid]/page-groups/[groupId].put").default;

    beforeAll(async () => {
      postHandler = (
        await import("#server/api/projects/[cuid]/page-groups/index.post")
      ).default;
      handler = (
        await import("#server/api/projects/[cuid]/page-groups/[groupId].put")
      ).default;
    });

    it("renames the group and replaces its rule set wholesale, re-matching candidates", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "pgput-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "pgput-project",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
          });
          await makePage({
            projectId: project.id,
            cuid: "pgput-page-boots",
            url: "/boots/hiking",
          });
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-07-14",
            pageUrl: "/boots/hiking",
            clicks: 7,
            impressions: 70,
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

          const result = await callEndpoint<PageGroupMutationResponse>(
            handler,
            {
              method: "PUT",
              params: { cuid: project.cuid, groupId: created.group.id },
              body: {
                name: "Footwear Renamed",
                rules: [{ field: "url", mode: "contains", term: "/boots/" }],
              },
            },
          );

          expect(result.group.name).toBe("Footwear Renamed");
          expect(result.group.matchedPageCount).toBe(1);
          expect(result.group.clicks).toBe(7);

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
                field: "url",
                mode: "contains",
                term: "/boots/",
                normalizedTerm: "/boots/",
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
        const owner = await makeUser({ id: "pgput-404-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgput-404-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "PUT",
            params: { cuid: project.cuid, groupId: "does-not-exist" },
            body: {
              name: "X",
              rules: [{ field: "url", mode: "contains", term: "x" }],
            },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    // Regression test for the Task 4 adapter rewire, which validated the
    // request body BEFORE resolving the group, so an invalid body against an
    // unknown groupId returned 400 instead of 404. The group must be
    // resolved/authorized first — see resolvePageGroup in
    // server/services/groups/page-group-writes.ts.
    it("returns 404 (not 400) for an unknown groupId even when the body is also invalid", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgput-404-400-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgput-404-400-project",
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

    // Same dead-catch finding as page-groups/index.post: isUniqueViolation
    // misses both the wrapped error's `.code` (undefined) and its `.message`
    // ("Failed query: update ..." — no "unique" text), so renaming into a
    // taken name throws the raw update error uncaught instead of a 409.
    it("on a duplicate name, throws the raw (unhandled) update error instead of a 409, leaving the rename unapplied", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgput-dupe-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgput-dupe-project",
        });

        await mockSession(owner.id);
        await callEndpoint(postHandler, {
          method: "POST",
          params: { cuid: project.cuid },
          body: {
            name: "Taken",
            rules: [{ field: "url", mode: "contains", term: "/shoes/" }],
          },
        });
        const original = await callEndpoint<PageGroupMutationResponse>(
          postHandler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "Original",
              rules: [{ field: "url", mode: "contains", term: "/boots/" }],
            },
          },
        );

        let caught: unknown;
        try {
          await callEndpoint(handler, {
            method: "PUT",
            params: { cuid: project.cuid, groupId: original.group.id },
            body: {
              name: "Taken",
              rules: [{ field: "url", mode: "contains", term: "/sandals/" }],
            },
          });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect((caught as { statusCode?: number }).statusCode).toBeUndefined();
        expect((caught as { cause?: { code?: string } }).cause?.code).toBe(
          "23505",
        );

        const persisted = await loadPersistedGroup(
          project.id,
          original.group.id,
        );
        expect(persisted!.row.name).toBe("Original");
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgput-owned-owner" });
        const intruder = await makeUser({ id: "pgput-owned-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgput-owned-project",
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
            method: "PUT",
            params: { cuid: project.cuid, groupId: created.group.id },
            body: {
              name: "X",
              rules: [{ field: "url", mode: "contains", term: "x" }],
            },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
