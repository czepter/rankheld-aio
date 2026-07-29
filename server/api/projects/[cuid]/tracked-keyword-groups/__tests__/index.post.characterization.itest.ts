// This test freezes
// server/api/projects/[cuid]/tracked-keyword-groups/index.post.ts's current
// response contract and persisted-row shape exactly as it behaves today,
// bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: RE-RECORDED (spec 6.3 finding 7). It was two loose
// statements -- INSERT trackedKeywordGroups, then (only on success) INSERT
// trackedKeywordGroupRules .onConflictDoNothing(), with a crash between them
// leaving a group row with zero rules. Both are one db.transaction() now
// (tracked-keyword-group.repo.ts#insertGroupWithRules). Nothing this file
// asserts changes: same rows, same body on the happy path.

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
  "POST /api/projects/[cuid]/tracked-keyword-groups characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keyword-groups/index.post").default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/tracked-keyword-groups/index.post"
        )
      ).default;
    });

    it("creates a group with its rules and returns {id, name}", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "tkgpost-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "tkgpost-project",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{ id: string; name: string }>(
            handler,
            {
              method: "POST",
              params: { cuid: project.cuid },
              body: {
                name: "Brand",
                rules: [{ mode: "contains", term: "nike" }],
              },
            },
          );

          expect(result.name).toBe("Brand");
          const normalized = { ...result, id: "<generated-cuid>" };
          expect(normalized).toMatchSnapshot();

          // Persisted-row assertion: the group row AND its rule row.
          const persisted = await loadPersistedGroup(project.id, result.id);
          expect(persisted).not.toBeNull();
          expect(persisted!.row).toMatchObject({
            projectId: project.id,
            name: "Brand",
          });
          // Rules are stored as a single serialized-expression row (mode
          // "expr"), not one row per input rule — normalizeKeywordGroupRules
          // wraps every leaf into one OR-tree row.
          expect(persisted!.rules).toHaveLength(1);
          expect(persisted!.rules[0]!.mode).toBe("expr");
          expect(JSON.parse(persisted!.rules[0]!.term)).toEqual({
            kind: "group",
            operator: "or",
            rules: [
              {
                kind: "rule",
                mode: "contains",
                term: "nike",
                normalizedTerm: "nike",
              },
            ],
          });
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects a body with no valid rules (all terms blank) with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgpost-badrule-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgpost-badrule-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { name: "Empty", rules: [{ mode: "contains", term: "   " }] },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const groups = await db
          .select()
          .from(trackedKeywordGroups)
          .where(eq(trackedKeywordGroups.projectId, project.id));
        expect(groups).toHaveLength(0);
      });
    });

    // Carried product finding (not fixed here): the endpoint's own catch
    // block checks `(error as {code?}).code === "23505"` to turn a duplicate
    // name into a 409. Under this drizzle-orm version, insert failures are
    // wrapped in a DrizzleQueryError whose OWN `.code` is undefined — the
    // Postgres `23505` lives on `error.cause.code` instead. So this branch is
    // dead: a duplicate name throws the raw DrizzleQueryError uncaught
    // (statusCode undefined) rather than a 409. Freezing that here.
    it("on a duplicate group name, throws the raw (unhandled) insert error instead of a 409 — the 23505 catch never matches", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgpost-dupe-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgpost-dupe-project",
        });
        const existing = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Brand",
        });

        await mockSession(owner.id);
        let caught: unknown;
        try {
          await callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              name: "Brand",
              rules: [{ mode: "contains", term: "adidas" }],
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

        const persisted = await loadPersistedGroup(project.id, existing.cuid);
        expect(persisted!.rules).toHaveLength(0);
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgpost-404-owner" });
        const intruder = await makeUser({ id: "tkgpost-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgpost-404-project",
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

    // Regression test for the Task 5 adapter rewire, which validated the
    // request body BEFORE resolving/authorizing the project, so an invalid
    // body against a foreign project cuid returned 400 instead of 404. The
    // project must be resolved/authorized first — see requireOwnedProject in
    // server/services/projects/ownership.ts.
    it("refuses a project owned by someone else with 404 even when the body is also invalid", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkgpost-404-400-owner" });
        const intruder = await makeUser({ id: "tkgpost-404-400-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkgpost-404-400-project",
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
