// This test freezes server/api/projects/[cuid]/page-groups/index.post.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: RE-RECORDED (spec 6.3 finding 7). It was a loose
// sequence -- INSERT pageGroups, then INSERT pageGroupRules
// .onConflictDoNothing(), with a crash between them leaving a group row with
// zero rules. Both statements are one db.transaction() now
// (page-group.repo.ts#insertGroupWithRules). Nothing this file asserts
// changes: same rows, same body on the happy path.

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
  "POST /api/projects/[cuid]/page-groups characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/page-groups/index.post").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/page-groups/index.post")
      ).default;
    });

    it("creates a group, matches candidate pages by rule, and returns the group detail", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "pgpost-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "pgpost-project",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
          });
          await makePage({
            projectId: project.id,
            cuid: "pgpost-page-shoes",
            url: "/shoes/nike",
          });
          await makePage({
            projectId: project.id,
            cuid: "pgpost-page-hats",
            url: "/hats/cap",
          });
          // fetchCanonicalPageGroupMetricRows needs GSC daily rows within the
          // filters' default date range to surface a page as a candidate.
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-07-14",
            pageUrl: "/shoes/nike",
            clicks: 10,
            impressions: 100,
          });
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-07-14",
            pageUrl: "/hats/cap",
            clicks: 3,
            impressions: 30,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<PageGroupMutationResponse>(
            handler,
            {
              method: "POST",
              params: { cuid: project.cuid },
              body: {
                name: "Footwear",
                rules: [{ field: "url", mode: "contains", term: "/shoes/" }],
              },
            },
          );

          expect(result.group.name).toBe("Footwear");
          expect(result.group.matchedPageCount).toBe(1);
          expect(result.group.clicks).toBe(10);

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
            result.group.id,
          );
          expect(persisted).not.toBeNull();
          expect(persisted!.row).toMatchObject({
            projectId: project.id,
            name: "Footwear",
          });
          // Rules persist as a single serialized-expression row.
          expect(persisted!.rules).toHaveLength(1);
          expect(persisted!.rules[0]!.mode).toBe("expr");
          expect(persisted!.rules[0]!.field).toBe("url");
          expect(JSON.parse(persisted!.rules[0]!.term)).toEqual({
            kind: "group",
            operator: "or",
            rules: [
              {
                kind: "rule",
                field: "url",
                mode: "contains",
                term: "/shoes/",
                normalizedTerm: "/shoes/",
              },
            ],
          });
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects a body with no valid rules with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgpost-badrule-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgpost-badrule-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "Empty",
              rules: [{ field: "url", mode: "contains", term: "   " }],
            },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const rows = await db
          .select()
          .from(pageGroups)
          .where(eq(pageGroups.projectId, project.id));
        expect(rows).toHaveLength(0);
      });
    });

    // Carried product finding (not fixed here): same dead-catch defect as
    // groups/index.post — isUniqueViolation's `error.code`/`error.message`
    // checks both miss the wrapped DrizzleQueryError (real 23505 is on
    // `error.cause.code`), so a duplicate name throws the raw insert error
    // uncaught instead of a 409.
    it("on a duplicate group name, throws the raw (unhandled) insert error instead of a 409", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgpost-dupe-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgpost-dupe-project",
        });

        await mockSession(owner.id);
        await callEndpoint(handler, {
          method: "POST",
          params: { cuid: project.cuid },
          body: {
            name: "Footwear",
            rules: [{ field: "url", mode: "contains", term: "/shoes/" }],
          },
        });

        let caught: unknown;
        try {
          await callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "Footwear",
              rules: [{ field: "url", mode: "contains", term: "/boots/" }],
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

        const rows = await db
          .select()
          .from(pageGroups)
          .where(eq(pageGroups.projectId, project.id));
        expect(rows).toHaveLength(1);
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgpost-404-owner" });
        const intruder = await makeUser({ id: "pgpost-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgpost-404-project",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "X",
              rules: [{ field: "url", mode: "contains", term: "x" }],
            },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    // Regression test for the Task 4 adapter rewire, which validated the
    // request body BEFORE resolving/authorizing the project, so an invalid
    // body against a foreign project cuid returned 400 instead of 404. The
    // project must be resolved/authorized first — see requireOwnedProject in
    // server/services/projects/ownership.ts.
    it("refuses a project owned by someone else with 404 even when the body is also invalid", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgpost-404-400-owner" });
        const intruder = await makeUser({ id: "pgpost-404-400-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgpost-404-400-project",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { name: "", rules: "not-an-array" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
