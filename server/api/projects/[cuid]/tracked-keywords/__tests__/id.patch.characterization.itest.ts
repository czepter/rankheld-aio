// This test freezes
// server/api/projects/[cuid]/tracked-keywords/[id].patch.ts's current
// response contract and persisted-row shape exactly as it behaves today,
// bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: NOT wrapped in db.transaction(). updateTrackedKeyword
// issues a loose sequence — one UPDATE on tracked_keywords, then (only if
// active/fetchFrequency changed) a separate recomputeSerpKeywordFrequency
// call that reads+writes serp_keywords. Any statement can fail after an
// earlier one committed.

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  serpKeywords,
  trackedKeywords,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makePage,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeTrackedKeywordGroup,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function loadPersistedTrackedKeyword(cuid: string) {
  const [row] = await db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.cuid, cuid))
    .limit(1);
  return row ?? null;
}

async function loadPersistedSerpKeyword(id: number) {
  const [row] = await db
    .select()
    .from(serpKeywords)
    .where(eq(serpKeywords.id, id))
    .limit(1);
  return row ?? null;
}

describeIntegration(
  "PATCH /api/projects/[cuid]/tracked-keywords/[id] characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/[id].patch").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/tracked-keywords/[id].patch")
      ).default;
    });

    it("persists targetPageId/groupId/active/fetchFrequency and returns the refreshed detail", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "tkpatch-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "tkpatch-project",
            rootUrl: "https://tkpatch.example.com",
          });
          const unit = await makeSerpKeyword({
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
            active: true,
            fetchFrequency: "medium",
          });
          const tracked = await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit.id,
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
            active: false,
            fetchFrequency: "low",
          });
          const page = await makePage({
            projectId: project.id,
            cuid: "tkpatch-page",
            url: "/alpha",
          });
          const group = await makeTrackedKeywordGroup({
            projectId: project.id,
            name: "Brand",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<Record<string, unknown>>(handler, {
            method: "PATCH",
            params: { cuid: project.cuid, id: tracked.cuid },
            body: {
              active: true,
              targetPageId: page.cuid,
              groupId: group.cuid,
              fetchFrequency: "high",
            },
          });

          expect(result).toMatchSnapshot();

          // Persisted-row assertion: the DB write, not just the response JSON.
          const persisted = await loadPersistedTrackedKeyword(tracked.cuid);
          expect(persisted).not.toBeNull();
          expect(persisted!.active).toBe(true);
          expect(persisted!.targetPageId).toBe(page.id);
          expect(persisted!.targetPageUrl).toBe("/alpha");
          expect(persisted!.groupId).toBe(group.id);
          expect(persisted!.fetchFrequency).toBe("high");

          // recomputeSerpKeywordFrequency runs because active/fetchFrequency
          // changed — the shared serp_keywords unit's own fetchFrequency is a
          // max() over every project tracking it, so it should now read
          // "high" too (this project is the only tracker).
          const unitAfter = await loadPersistedSerpKeyword(unit.id);
          expect(unitAfter!.fetchFrequency).toBe("high");
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears targetPageId and groupId when explicitly set to null", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkpatch-clear-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkpatch-clear-project",
        });
        const unit = await makeSerpKeyword({
          keyword: "beta keyword",
          normalizedKeyword: "beta keyword",
        });
        const page = await makePage({
          projectId: project.id,
          cuid: "tkpatch-clear-page",
          url: "/beta",
        });
        const group = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Generic",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "beta keyword",
          normalizedKeyword: "beta keyword",
          targetPageId: page.id,
          targetPageUrl: "/beta",
          groupId: group.id,
        });

        await mockSession(owner.id);
        await callEndpoint(handler, {
          method: "PATCH",
          params: { cuid: project.cuid, id: tracked.cuid },
          body: { targetPageId: null, groupId: null },
        });

        const persisted = await loadPersistedTrackedKeyword(tracked.cuid);
        expect(persisted!.targetPageId).toBeNull();
        expect(persisted!.targetPageUrl).toBeNull();
        expect(persisted!.groupId).toBeNull();
      });
    });

    it("leaves untouched columns as-is for a partial body (no active/fetchFrequency change -> no recompute)", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkpatch-partial-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkpatch-partial-project",
        });
        const unit = await makeSerpKeyword({
          keyword: "gamma keyword",
          normalizedKeyword: "gamma keyword",
          fetchFrequency: "low",
        });
        const page = await makePage({
          projectId: project.id,
          cuid: "tkpatch-partial-page",
          url: "/gamma",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "gamma keyword",
          normalizedKeyword: "gamma keyword",
          active: true,
          fetchFrequency: "medium",
        });

        await mockSession(owner.id);
        await callEndpoint(handler, {
          method: "PATCH",
          params: { cuid: project.cuid, id: tracked.cuid },
          body: { targetPageId: page.cuid },
        });

        const persisted = await loadPersistedTrackedKeyword(tracked.cuid);
        // active/fetchFrequency untouched by this partial body.
        expect(persisted!.active).toBe(true);
        expect(persisted!.fetchFrequency).toBe("medium");
        expect(persisted!.targetPageId).toBe(page.id);

        // No active/fetchFrequency change in the patch -> recompute never ran
        // -> the shared unit's own fetchFrequency stays at its original "low".
        const unitAfter = await loadPersistedSerpKeyword(unit.id);
        expect(unitAfter!.fetchFrequency).toBe("low");
      });
    });

    it("rejects an unknown fetchFrequency with 404 not_found-shaped error and does not persist", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkpatch-badfreq-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkpatch-badfreq-project",
        });
        const unit = await makeSerpKeyword({
          keyword: "delta keyword",
          normalizedKeyword: "delta keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "delta keyword",
          normalizedKeyword: "delta keyword",
          fetchFrequency: "medium",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid, id: tracked.cuid },
            body: { fetchFrequency: "extreme" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });

        const persisted = await loadPersistedTrackedKeyword(tracked.cuid);
        expect(persisted!.fetchFrequency).toBe("medium");
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tkpatch-404-owner" });
        const intruder = await makeUser({ id: "tkpatch-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tkpatch-404-project",
        });
        const unit = await makeSerpKeyword({
          keyword: "epsilon keyword",
          normalizedKeyword: "epsilon keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "epsilon keyword",
          normalizedKeyword: "epsilon keyword",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: project.cuid, id: tracked.cuid },
            body: { active: true },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
