// This test freezes
// server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get.ts's current
// response contract exactly as it behaves today, bugs included. Sub-project 4
// moves this endpoint's queries onto the service layer; this snapshot is the
// gate that move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "GET /api/projects/:cuid/tracked-keywords/:id/snapshot characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "snap-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-snap",
          rootUrl: "https://snap.example.com",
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
        });
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: "2026-07-14",
          items: [
            {
              rank: 5,
              url: "https://snap.example.com/alpha",
              domain: "snap.example.com",
              title: "Alpha",
            },
          ],
        });
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: "2026-07-15",
          items: [
            {
              rank: 3,
              url: "https://snap.example.com/alpha",
              domain: "snap.example.com",
              title: "Alpha",
            },
            {
              rank: 7,
              url: "https://rival.com/alpha",
              domain: "rival.com",
              title: "Rival",
            },
          ],
          features: ["featured_snippet"],
          fetchedAt: new Date("2026-07-15T04:00:00.000Z"),
        });

        await mockSession(owner.id);
        const result = await callEndpoint<Record<string, unknown>>(handler, {
          params: { cuid: project.cuid, id: tracked.cuid },
        });

        // Hand-check: only the latest day (07-15) is returned, own rank 3.
        expect(result.ownRank).toBe(3);
        // The day the SERP represents, not when the row was fetched —
        // upsertRanking rewrites fetchedAt to now on every conflict.
        expect(result.measuredAt).toBe("2026-07-15");

        expect(result).toMatchSnapshot();
      });
    });

    it("returns 404 when the tracked keyword has no measured ranking yet", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "snap-pending-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-snap-pending",
        });
        const unit = await makeSerpKeyword({
          keyword: "pending keyword",
          normalizedKeyword: "pending keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "pending keyword",
          normalizedKeyword: "pending keyword",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid, id: tracked.cuid },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("returns 404 for a tracked keyword owned by a different user's project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "snap-owner-2" });
        const other = await makeUser({ id: "snap-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-snap-guarded",
        });
        const unit = await makeSerpKeyword({
          keyword: "guarded keyword",
          normalizedKeyword: "guarded keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "guarded keyword",
          normalizedKeyword: "guarded keyword",
        });
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: "2026-07-15",
          items: [
            {
              rank: 1,
              url: "https://guarded.example.com/",
              domain: "guarded.example.com",
              title: "Guarded",
            },
          ],
        });

        // Non-vacuous: dropping the ownership filter would resolve the
        // owner's project (and this tracked keyword's snapshot) for the
        // intruder session instead of 404ing.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid, id: tracked.cuid },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
