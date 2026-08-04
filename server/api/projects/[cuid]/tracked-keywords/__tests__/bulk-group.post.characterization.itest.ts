// This test freezes
// server/api/projects/[cuid]/tracked-keywords/bulk-group.post.ts's response
// contract and persisted-row shape. It mirrors
// bulk-frequency.post.characterization.itest.ts: bulkUpdateTrackedKeywords
// delegates per-keyword to updateTrackedKeyword (Task 5 of the serp-tracking
// UI redesign plan), so ownership checks and group-pin semantics live in one
// place. Unowned/nonexistent ids are skipped, not fatal — `updated` counts
// only successful writes.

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
  makeTrackedKeywordGroup,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "POST /api/projects/:cuid/tracked-keywords/bulk-group characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/bulk-group.post").default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/tracked-keywords/bulk-group.post"
        )
      ).default;
    });

    it("assigns a group to every listed keyword, skipping ids the project doesn't own", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkgroup-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkgroup",
        });
        const group = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Brand",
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
          cuid: "bulkgroup-a",
        });
        const trackedB = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unitB.id,
          keyword: "beta keyword",
          normalizedKeyword: "beta keyword",
          cuid: "bulkgroup-b",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean; updated: number }>(
          handler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              ids: [trackedA.cuid, trackedB.cuid, "not-a-real-cuid"],
              groupId: group.cuid,
            },
          },
        );

        expect(result).toEqual({ ok: true, updated: 2 });

        const persistedA = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, trackedA.id));
        expect(persistedA[0]!.groupId).toBe(group.id);

        const persistedB = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, trackedB.id));
        expect(persistedB[0]!.groupId).toBe(group.id);
      });
    });

    it("clears the group when groupId is null", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkgroup-clear-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkgroup-clear",
        });
        const group = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Brand",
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
          cuid: "bulkgroup-clear-a",
          groupId: group.id,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean; updated: number }>(
          handler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [tracked.cuid], groupId: null },
          },
        );

        expect(result).toEqual({ ok: true, updated: 1 });

        const [persisted] = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, tracked.id));
        expect(persisted!.groupId).toBeNull();
      });
    });

    it("rejects an empty ids list with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkgroup-empty-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkgroup-empty",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [], groupId: null },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("rejects more ids than MAX_BULK_TRACKED_KEYWORD_IDS with 400", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkgroup-toomany-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkgroup-toomany",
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
            body: { ids, groupId: null },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkgroup-404-owner" });
        const intruder = await makeUser({ id: "bulkgroup-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkgroup-404",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [], groupId: null },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
