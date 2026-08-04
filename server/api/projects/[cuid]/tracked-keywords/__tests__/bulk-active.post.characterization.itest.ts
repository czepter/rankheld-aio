// This test freezes
// server/api/projects/[cuid]/tracked-keywords/bulk-active.post.ts's response
// contract and persisted-row shape. It mirrors
// bulk-frequency.post.characterization.itest.ts: bulkUpdateTrackedKeywords
// delegates per-keyword to updateTrackedKeyword (Task 5 of the serp-tracking
// UI redesign plan). Unlike bulk-group/bulk-target-page, `active` has no
// "missing means clear" semantics — it's a required boolean, so a missing or
// non-boolean value is a 400, not an implicit false.

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { trackedKeywords } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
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

describeIntegration(
  "POST /api/projects/:cuid/tracked-keywords/bulk-active characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/bulk-active.post").default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/tracked-keywords/bulk-active.post"
        )
      ).default;
    });

    it("pauses every listed keyword, skipping ids the project doesn't own", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkactive-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkactive",
        });
        const unitA = await makeSerpKeyword({
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
        });
        const unitB = await makeSerpKeyword({
          keyword: "beta keyword",
          normalizedKeyword: "beta keyword",
        });
        const trackedA = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unitA.id,
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
          cuid: "bulkactive-a",
          active: true,
        });
        const trackedB = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unitB.id,
          keyword: "beta keyword",
          normalizedKeyword: "beta keyword",
          cuid: "bulkactive-b",
          active: true,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean; updated: number }>(
          handler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              ids: [trackedA.cuid, trackedB.cuid, "not-a-real-cuid"],
              active: false,
            },
          },
        );

        expect(result).toEqual({ ok: true, updated: 2 });

        const persistedA = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, trackedA.id));
        expect(persistedA[0]!.active).toBe(false);

        const persistedB = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, trackedB.id));
        expect(persistedB[0]!.active).toBe(false);
      });
    });

    it("rejects a missing active flag with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkactive-missing-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkactive-missing",
        });
        const unit = await makeSerpKeyword({
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
          cuid: "bulkactive-missing-a",
          active: true,
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [tracked.cuid] },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const [persisted] = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, tracked.id));
        expect(persisted!.active).toBe(true);
      });
    });

    it("rejects a non-boolean active flag with 400", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkactive-nonbool-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkactive-nonbool",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: ["whatever"], active: "false" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("rejects an empty ids list with 400", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkactive-empty-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkactive-empty",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [], active: false },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("rejects more ids than MAX_BULK_TRACKED_KEYWORD_IDS with 400", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkactive-toomany-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkactive-toomany",
        });

        const { MAX_BULK_TRACKED_KEYWORD_IDS } = await import(
          "#server/services/serp/writes"
        );
        const ids = Array.from(
          { length: MAX_BULK_TRACKED_KEYWORD_IDS + 1 },
          (_, i) => `fake-id-${i}`,
        );

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids, active: false },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("deduplicates repeated ids instead of counting the same write twice", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkactive-dedup-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkactive-dedup",
        });
        const unit = await makeSerpKeyword({
          keyword: "dedup keyword",
          normalizedKeyword: "dedup keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "dedup keyword",
          normalizedKeyword: "dedup keyword",
          cuid: "bulkactive-dedup-a",
          active: true,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean; updated: number }>(
          handler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              ids: [tracked.cuid, tracked.cuid, tracked.cuid],
              active: false,
            },
          },
        );

        expect(result).toEqual({ ok: true, updated: 1 });
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkactive-404-owner" });
        const intruder = await makeUser({ id: "bulkactive-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkactive-404",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [], active: false },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
