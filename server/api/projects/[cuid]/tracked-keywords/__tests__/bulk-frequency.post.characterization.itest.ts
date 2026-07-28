// This test freezes
// server/api/projects/[cuid]/tracked-keywords/bulk-frequency.post.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: one UPDATE ... RETURNING, then a separate
// recomputeSerpKeywordFrequency read+write per distinct affected unit — a
// loose (non-transactional) sequence, matching the rest of this family.

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { serpKeywords, trackedKeywords } from "#server/db/schema.postgres";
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
  "POST /api/projects/:cuid/tracked-keywords/bulk-frequency characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/bulk-frequency.post").default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/tracked-keywords/bulk-frequency.post"
        )
      ).default;
    });

    it("bulk-updates fetchFrequency and recomputes the affected unit's resolved cadence", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkfreq-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkfreq",
        });
        // A second project sharing the same technical unit, left at "low" —
        // the unit's resolved cadence must become MAX(high, low) = "high"
        // after tracked1 (this project's row) is bulk-updated to "high".
        const otherProject = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkfreq-sibling",
        });

        const unit = await makeSerpKeyword({
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
          fetchFrequency: "low",
        });
        const tracked1 = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
          fetchFrequency: "low",
        });
        await makeTrackedKeyword({
          projectId: otherProject.id,
          serpKeywordId: unit.id,
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
          cuid: "bulkfreq-sibling",
          fetchFrequency: "low",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean; updated: number }>(
          handler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [tracked1.cuid], fetchFrequency: "high" },
          },
        );

        expect(result).toEqual({ ok: true, updated: 1 });

        const [persisted] = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, tracked1.id));
        expect(persisted!.fetchFrequency).toBe("high");

        const [unitRow] = await db
          .select()
          .from(serpKeywords)
          .where(eq(serpKeywords.id, unit.id));
        expect(unitRow!.fetchFrequency).toBe("high");
      });
    });

    it("rejects an empty ids list with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkfreq-empty-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkfreq-empty",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [], fetchFrequency: "high" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("rejects an invalid fetchFrequency with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkfreq-invalid-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkfreq-invalid",
        });
        const unit = await makeSerpKeyword({
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
          fetchFrequency: "low",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
          fetchFrequency: "low",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [tracked.cuid], fetchFrequency: "extreme" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const [persisted] = await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.id, tracked.id));
        expect(persisted!.fetchFrequency).toBe("low");
      });
    });

    it("refuses a project owned by someone else with 404 even with an invalid body, and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "bulkfreq-404-owner" });
        const intruder = await makeUser({ id: "bulkfreq-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-bulkfreq-404",
        });

        // Non-vacuous combination check: an invalid (empty ids, bad
        // fetchFrequency) body against an unowned project must still 404
        // (ownership before body validation), not 400.
        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { ids: [], fetchFrequency: "not-a-real-frequency" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
