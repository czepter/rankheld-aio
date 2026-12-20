// This test freezes server/api/projects/[cuid]/competitors/index.get.ts's
// current response contract exactly as it behaves today, bugs included.
// Sub-project 4 moves this endpoint's queries onto the service layer; this
// snapshot is the gate that move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedCompetitor,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "GET /api/projects/:cuid/competitors characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/competitors/index.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/competitors/index.get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "competitors-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-competitors",
            rootUrl: "https://competitors.example.com",
          });

          const unit1 = await makeSerpKeyword({
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit1.id,
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
            active: true,
          });
          await makeSerpRanking({
            serpKeywordId: unit1.id,
            date: "2026-07-15",
            items: [
              {
                rank: 1,
                url: "https://competitors.example.com/alpha",
                domain: "competitors.example.com",
                title: "Own",
              },
              {
                rank: 3,
                url: "https://rival.com/alpha",
                domain: "rival.com",
                title: "Rival Alpha",
              },
            ],
          });

          const unit2 = await makeSerpKeyword({
            keyword: "beta keyword",
            normalizedKeyword: "beta keyword",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit2.id,
            keyword: "beta keyword",
            normalizedKeyword: "beta keyword",
            active: true,
          });
          await makeSerpRanking({
            serpKeywordId: unit2.id,
            date: "2026-07-15",
            items: [
              {
                rank: 8,
                url: "https://rival.com/beta",
                domain: "rival.com",
                title: "Rival Beta",
              },
            ],
          });

          // Inactive tracked keyword — latestSerpItemsByKeyword filters to
          // `active` only, so this ranking must never affect the summary
          // below even though rival.com ranks #1 here.
          const unit3 = await makeSerpKeyword({
            keyword: "gamma keyword",
            normalizedKeyword: "gamma keyword",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit3.id,
            keyword: "gamma keyword",
            normalizedKeyword: "gamma keyword",
            active: false,
          });
          await makeSerpRanking({
            serpKeywordId: unit3.id,
            date: "2026-07-15",
            items: [
              {
                rank: 1,
                url: "https://rival.com/gamma",
                domain: "rival.com",
                title: "Rival Gamma",
              },
            ],
          });

          const rival = await makeTrackedCompetitor({
            projectId: project.id,
            domain: "rival.com",
            label: "Rival Co",
          });
          const absent = await makeTrackedCompetitor({
            projectId: project.id,
            domain: "absent.com",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            competitors: Array<Record<string, unknown>>;
          }>(handler, { params: { cuid: project.cuid } });

          const sorted = [...result.competitors].sort((a, b) =>
            String(a.domain).localeCompare(String(b.domain)),
          );

          // Hand-check: rival.com ranks in both active keywords (3, 8), never
          // the inactive one's rank 1. avgPosition = (3+8)/2 = 5.5,
          // coveragePct (renamed from visibilityPct) = 2/2*100 = 100,
          // overlapCount = 2. No search volume was seeded for either
          // keyword, so visibilityScore falls back to the unweighted CTR
          // mean: (ctrWeight(3)=40 + ctrWeight(8)=9) / 2 = 24.5.
          expect(sorted.find((c) => c.id === rival.cuid)).toMatchObject({
            domain: "rival.com",
            label: "Rival Co",
            avgPosition: 5.5,
            coveragePct: 100,
            visibilityScore: 24.5,
            visibilityWeighted: false,
            overlapCount: 2,
          });
          // absent.com never appears in any active keyword's SERP.
          expect(sorted.find((c) => c.id === absent.cuid)).toMatchObject({
            domain: "absent.com",
            label: null,
            avgPosition: null,
            coveragePct: 0,
            visibilityScore: 0,
            visibilityWeighted: false,
            overlapCount: 0,
          });

          expect({ competitors: sorted }).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "competitors-owner-2" });
        const other = await makeUser({ id: "competitors-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-competitors-guarded",
        });

        // Non-vacuous: requireProjectAccessForEvent's ownership filter, dropped, would
        // resolve the owner's project for this intruder session.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
