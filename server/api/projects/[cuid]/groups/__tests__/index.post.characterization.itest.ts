// This test freezes server/api/projects/[cuid]/groups/index.post.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: RE-RECORDED (spec 6.3 finding 7). It was a loose
// sequence -- INSERT keywordGroups, then INSERT keywordGroupRules
// .onConflictDoNothing(), with a crash between them leaving a group row with
// zero rules. Both statements are one db.transaction() now
// (keyword-group.repo.ts#insertGroupWithRules). Nothing this file asserts
// changes: the happy path writes the same rows and returns the same body.

import { and, eq } from "drizzle-orm";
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
    .where(and(eq(keywordGroups.cuid, cuid), eq(keywordGroups.projectId, projectId)))
    .limit(1);
  if (!row) return null;

  const rules = await db
    .select()
    .from(keywordGroupRules)
    .where(eq(keywordGroupRules.groupId, row.id));

  return { row, rules };
}

// rules[].id and ruleTree[].id are derived from auto-generated row cuids
// (keyword_group_rules.cuid / the group's own cuid), which are random on
// every insert — not stable across test runs — so they must be redacted
// before snapshotting, same as the top-level group.id.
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
  "POST /api/projects/[cuid]/groups characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/groups/index.post").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/groups/index.post")
      ).default;
    });

    it("creates a group, matches candidate queries by rule, and returns the group detail (metrics zeroed with no GSC property)", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "gpost-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "gpost-project",
          });
          // Matches the "shoe" contains-rule.
          await makeKeywordQuery({
            projectId: project.id,
            query: "running shoes",
            normalizedQuery: "running shoes",
          });
          // Does not match.
          await makeKeywordQuery({
            projectId: project.id,
            query: "best hats",
            normalizedQuery: "best hats",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<KeywordGroupMutationResponse>(
            handler,
            {
              method: "POST",
              params: { cuid: project.cuid },
              body: {
                name: "Footwear",
                rules: [{ mode: "contains", term: "shoe" }],
              },
            },
          );

          expect(result.group.name).toBe("Footwear");
          expect(result.group.matchedQueryCount).toBe(1);
          // No GSC property exists for this project, so
          // fetchKeywordGroupQueryMetrics never queries (propertyIds.length
          // === 0 short-circuits to an empty map) — metrics are all zeroed.
          expect(result.group.clicks).toBe(0);
          expect(result.group.impressions).toBe(0);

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
          expect(JSON.parse(persisted!.rules[0]!.term)).toEqual({
            kind: "group",
            operator: "or",
            rules: [
              { kind: "rule", mode: "contains", term: "shoe", normalizedTerm: "shoe" },
            ],
          });
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects a body with no valid rules with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gpost-badrule-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gpost-badrule-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { name: "Empty", rules: [{ mode: "contains", term: "   " }] },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const rows = await db
          .select()
          .from(keywordGroups)
          .where(eq(keywordGroups.projectId, project.id));
        expect(rows).toHaveLength(0);
      });
    });

    // Carried product finding (not fixed here): `isUniqueViolation` checks
    // `error.code === "23505"` OR a `/unique/i` match against `error.message`,
    // meant to catch a duplicate group name and turn it into a 409. Under
    // this drizzle-orm version the insert failure is wrapped in a
    // DrizzleQueryError whose own `.message` is "Failed query: insert into
    // ..." (no "unique" text) and whose own `.code` is undefined — the real
    // 23505 lives on `error.cause.code`. Both branches of isUniqueViolation
    // miss, so a duplicate name throws the raw insert error uncaught instead
    // of a 409. Same defect family as tracked-keyword-groups and competitors.
    it("on a duplicate group name, throws the raw (unhandled) insert error instead of a 409", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gpost-dupe-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gpost-dupe-project",
        });

        await mockSession(owner.id);
        await callEndpoint(handler, {
          method: "POST",
          params: { cuid: project.cuid },
          body: { name: "Footwear", rules: [{ mode: "contains", term: "shoe" }] },
        });

        let caught: unknown;
        try {
          await callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { name: "Footwear", rules: [{ mode: "contains", term: "boot" }] },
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
          .from(keywordGroups)
          .where(eq(keywordGroups.projectId, project.id));
        expect(rows).toHaveLength(1);
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gpost-404-owner" });
        const intruder = await makeUser({ id: "gpost-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gpost-404-project",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { name: "X", rules: [{ mode: "contains", term: "x" }] },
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
        const owner = await makeUser({ id: "gpost-404-400-owner" });
        const intruder = await makeUser({ id: "gpost-404-400-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gpost-404-400-project",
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
