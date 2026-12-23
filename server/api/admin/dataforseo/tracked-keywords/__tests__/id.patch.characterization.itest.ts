// This test freezes
// server/api/admin/dataforseo/tracked-keywords/[id].patch.ts's current
// response contract and persisted-row behavior exactly as it behaves today.
//
// Unlike the project-scoped SERP adapters, this endpoint is deliberately NOT
// rewired as part of Task 7: it is admin-only, keyed by the raw numeric
// `trackedKeywords.id` rather than a project cuid, and has no
// `requireProjectAccess` equivalent to resolve against (there is no
// authenticated project owner in this request at all — only an admin
// session). Forcing it into the `requireProjectAccess` + service-adapter
// pattern used by the rest of this sub-project would mean inventing a new,
// unscoped "any tracked keyword by internal id" service method solely for
// this one admin tool, which is a worse shape than the direct query it has
// today. It keeps importing `recomputeSerpKeywordFrequency` from
// server/utils/serp-keywords.ts, which is why that module cannot be
// retired — see docs/superpowers/notes/2026-07-26-layering-violations.md.
//
// This itest exists to lock the contract down with a real database round
// trip (the existing server/api/admin/__tests__/dataforseo-tracked-keywords.test.ts
// already pins the same behavior with mocked db/drizzle calls; this adds the
// real-DB coverage the rest of sub-project 4 uses, plus the 400-before-404
// combination case).

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  serpKeywordFrequencyChanges,
  serpKeywords,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockAdminSession(isAdmin: boolean) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({
    session: { id: "admin-session" },
    user: { id: "admin-user", role: isAdmin ? "admin" : "member" },
  });
}

async function loadTrackedKeyword(id: number) {
  const [row] = await db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.id, id));
  return row ?? null;
}

describeIntegration(
  "PATCH /api/admin/dataforseo/tracked-keywords/[id] characterization",
  () => {
    let handler: typeof import("#server/api/admin/dataforseo/tracked-keywords/[id].patch").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/admin/dataforseo/tracked-keywords/[id].patch")
      ).default;
    });

    it("toggles active and keeps the cadence of a unit nobody tracks any more", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "adminpatch-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "adminpatch-project",
        });
        const unit = await makeSerpKeyword({
          keyword: "buy shoes",
          normalizedKeyword: "buy shoes",
          fetchFrequency: "high",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "buy shoes",
          normalizedKeyword: "buy shoes",
          active: true,
          fetchFrequency: "high",
        });

        await mockAdminSession(true);
        const result = await callEndpoint<{ ok: boolean }>(handler, {
          method: "PATCH",
          params: { id: String(tracked.id) },
          body: { active: false },
        });

        expect(result).toEqual({ ok: true });

        const persisted = await loadTrackedKeyword(tracked.id);
        expect(persisted?.active).toBe(false);

        // A paused unit is not measured, so falling back to the default would
        // only log a switch that never happened.
        const [refreshedUnit] = await db
          .select()
          .from(serpKeywords)
          .where(eq(serpKeywords.id, unit.id));
        expect(refreshedUnit?.fetchFrequency).toBe("high");
        expect(await db.select().from(serpKeywordFrequencyChanges)).toEqual([]);

        // Reactivating is where the recompute shows: nothing changed, no row.
        await callEndpoint(handler, {
          method: "PATCH",
          params: { id: String(tracked.id) },
          body: { active: true },
        });
        expect(await db.select().from(serpKeywordFrequencyChanges)).toEqual([]);
      });
    });

    it("403s a non-admin session before touching the database", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "adminpatch-403-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "adminpatch-403-project",
        });
        const unit = await makeSerpKeyword({
          keyword: "kw",
          normalizedKeyword: "kw",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "kw",
          normalizedKeyword: "kw",
        });

        await mockAdminSession(false);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { id: String(tracked.id) },
            body: { active: false },
          }),
        ).rejects.toMatchObject({ statusCode: 403 });

        const persisted = await loadTrackedKeyword(tracked.id);
        expect(persisted?.active).toBe(true);
      });
    });

    it("400s on a non-numeric id, before validating the body", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(true);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { id: "not-a-number" },
            body: { active: "not-a-boolean" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("400s on a non-boolean active body field", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "adminpatch-400body-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "adminpatch-400body-project",
        });
        const unit = await makeSerpKeyword({
          keyword: "kw2",
          normalizedKeyword: "kw2",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "kw2",
          normalizedKeyword: "kw2",
        });

        await mockAdminSession(true);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { id: String(tracked.id) },
            body: { active: "yes" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("404s when the id does not match any tracked keyword", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(true);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { id: "999999" },
            body: { active: true },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("400s (not 404) when both a non-boolean body AND a nonexistent id are present — body validation runs before the row lookup", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(true);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { id: "999999" },
            body: { active: "not-a-boolean" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });
  },
);
