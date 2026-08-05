// This test freezes
// server/api/projects/[cuid]/tracked-keywords/bulk-target-page.post.ts's
// response contract and persisted-row shape. It mirrors
// bulk-frequency.post.characterization.itest.ts: bulkUpdateTrackedKeywords
// delegates per-keyword to updateTrackedKeyword (Task 5 of the serp-tracking
// UI redesign plan), so ownership checks and target-page resolution live in
// one place. Unowned/nonexistent ids are skipped, not fatal — `updated`
// counts only successful writes.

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
  makePage,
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
  "POST /api/projects/:cuid/tracked-keywords/bulk-target-page characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/bulk-target-page.post").default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/tracked-keywords/bulk-target-page.post"
        )
      ).default;
    });

    it("assigns a target page to every listed keyword, skipping ids the project doesn't own", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulktp-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulktp",
        });
        const page = await makePage({
          projectId: project.id,
          cuid: "bulktp-page",
          url: "/alpha",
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
          cuid: "bulktp-a",
        });
        const trackedB = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unitB.id,
          keyword: "beta keyword",
          normalizedKeyword: "beta keyword",
          cuid: "bulktp-b",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean; updated: number }>(
          handler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: {
              ids: [trackedA.cuid, trackedB.cuid, "not-a-real-cuid"],
              targetPageId: page.cuid,
            },
          },
        );

        expect(result).toEqual({ ok: true, updated: 2 });

        const persistedA = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, trackedA.id));
        expect(persistedA[0]!.targetPageId).toBe(page.id);
        expect(persistedA[0]!.targetPageUrl).toBe("/alpha");

        const persistedB = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, trackedB.id));
        expect(persistedB[0]!.targetPageId).toBe(page.id);
        expect(persistedB[0]!.targetPageUrl).toBe("/alpha");
      });
    });

    it("clears the target page when targetPageId is null", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulktp-clear-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulktp-clear",
        });
        const page = await makePage({
          projectId: project.id,
          cuid: "bulktp-clear-page",
          url: "/alpha",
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
          cuid: "bulktp-clear-a",
          targetPageId: page.id,
          targetPageUrl: page.url,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean; updated: number }>(
          handler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [tracked.cuid], targetPageId: null },
          },
        );

        expect(result).toEqual({ ok: true, updated: 1 });

        const [persisted] = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, tracked.id));
        expect(persisted!.targetPageId).toBeNull();
        expect(persisted!.targetPageUrl).toBeNull();
      });
    });

    it("rejects an empty ids list with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulktp-empty-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulktp-empty",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [], targetPageId: null },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("rejects more ids than MAX_BULK_TRACKED_KEYWORD_IDS with 400", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulktp-toomany-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulktp-toomany",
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
            body: { ids, targetPageId: null },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulktp-404-owner" });
        const intruder = await makeUser({ id: "bulktp-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulktp-404",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [], targetPageId: null },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
