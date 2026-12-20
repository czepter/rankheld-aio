// This test freezes server/api/projects/[cuid]/competitors/suggestions.get.ts's
// current response contract exactly as it behaves today, bugs included.
// Sub-project 4 (Task 7) moves this endpoint's queries onto the service
// layer (server/services/serp/competitors.ts's `suggestCompetitorDomains`,
// which already exists and takes `rootUrl` as an explicit argument instead
// of looking the project up itself the way
// server/utils/tracked-competitors.ts's version does); this snapshot is the
// gate that move must reproduce byte-for-byte.
//
// This endpoint currently resolves ownership via
// server/utils/keyword-groups.ts's `requireProjectAccessForEvent`, not
// server/services/projects/access.ts's `requireProjectAccess` (unlike its
// sibling competitors endpoints) — the 404 case below pins the same
// not-owned -> 404 behavior regardless of which resolver is used.

import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedCompetitor,
  makeTrackedCompetitorDecline,
  makeTrackedKeyword,
  makeUser,
  FIXED_NOW,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// Fixtures are stamped at FIXED_NOW, but the lookback windows read the wall
// clock — without a frozen Date this test rots once FIXED_NOW ages out.
beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "GET /api/projects/[cuid]/competitors/suggestions characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/competitors/suggestions.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/competitors/suggestions.get")
      ).default;
    });

    it("suggests domains occurring in >=3 active-keyword SERPs, excluding own/tracked/declined/blocklisted domains", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "csugg-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "csugg-project",
          rootUrl: "https://mysite.com",
        });

        // Three active tracked keywords, each ranking rival.com — crosses
        // the >=3 occurrence threshold.
        for (let i = 0; i < 3; i++) {
          const unit = await makeSerpKeyword({
            keyword: `keyword ${i}`,
            normalizedKeyword: `keyword ${i}`,
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit.id,
            keyword: `keyword ${i}`,
            normalizedKeyword: `keyword ${i}`,
            active: true,
          });
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-15",
            items: [
              {
                rank: 1,
                url: "https://mysite.com/a",
                domain: "mysite.com",
                title: "Own",
              },
              {
                rank: 2,
                url: "https://rival.com/a",
                domain: "rival.com",
                title: "Rival",
              },
              {
                rank: 5,
                url: "https://tracked-already.com/a",
                domain: "tracked-already.com",
                title: "Already tracked",
              },
              {
                rank: 6,
                url: "https://declined.com/a",
                domain: "declined.com",
                title: "Declined",
              },
            ],
          });
        }

        // Inactive keyword: its ranking must never contribute to the count.
        const inactiveUnit = await makeSerpKeyword({
          keyword: "inactive keyword",
          normalizedKeyword: "inactive keyword",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: inactiveUnit.id,
          keyword: "inactive keyword",
          normalizedKeyword: "inactive keyword",
          active: false,
        });
        await makeSerpRanking({
          serpKeywordId: inactiveUnit.id,
          date: "2026-07-15",
          items: [
            {
              rank: 1,
              url: "https://only-in-inactive.com/a",
              domain: "only-in-inactive.com",
              title: "Only in inactive",
            },
          ],
        });

        await makeTrackedCompetitor({
          projectId: project.id,
          domain: "tracked-already.com",
        });
        await makeTrackedCompetitorDecline({
          projectId: project.id,
          domain: "declined.com",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          suggestions: Array<{
            domain: string;
            occurrenceCount: number;
            totalKeywordCount: number;
            avgPosition: number | null;
            kind: "site" | "directory";
          }>;
        }>(handler, { params: { cuid: project.cuid } });

        // rival.com ranks 2 in all three active keywords -> avgPosition 2.
        expect(result).toEqual({
          suggestions: [
            {
              domain: "rival.com",
              occurrenceCount: 3,
              totalKeywordCount: 3,
              avgPosition: 2,
              kind: "site",
            },
          ],
        });
      });
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "csugg-owner-2" });
        const intruder = await makeUser({ id: "csugg-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "csugg-project-guarded",
        });

        await mockSession(intruder.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("returns 401 when unauthenticated", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "csugg-owner-3" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "csugg-project-anon",
        });

        await mockSession(null);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 401 });
      });
    });
  },
);
