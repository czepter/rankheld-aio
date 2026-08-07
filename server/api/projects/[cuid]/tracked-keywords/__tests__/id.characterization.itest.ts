// This test freezes server/api/projects/[cuid]/tracked-keywords/[id].get.ts's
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
  makeDailyQuery,
  makeGscProperty,
  makeKeywordQuery,
  makeKeywordSearchVolume,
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

// getTrackedKeywordDetail derives its GSC-overlay windows from a bare
// `new Date()` (since28/since56), not from any query param — pinning the
// clock to FIXED_NOW (2026-07-15T12:00:00Z) is the only way to make the
// since28 (2026-06-17) / since56 (2026-05-20) boundaries deterministic.
describeIntegration(
  "GET /api/projects/:cuid/tracked-keywords/:id characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/[id].get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/tracked-keywords/[id].get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "detail-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-detail",
            rootUrl: "https://detail.example.com",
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
          await makeKeywordSearchVolume({
            normalizedKeyword: "alpha keyword",
            searchVolume: 800,
          });

          // Rank history: current (07-15, rank2) / previous (07-14, rank3) ->
          // change = 3-2 = +1. best=2, worst=5, avg=(5+3+2)/3=3.33.
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-13",
            items: [
              {
                rank: 5,
                url: "https://detail.example.com/alpha",
                domain: "detail.example.com",
                title: "Alpha",
              },
            ],
          });
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-14",
            items: [
              {
                rank: 3,
                url: "https://detail.example.com/alpha",
                domain: "detail.example.com",
                title: "Alpha",
              },
            ],
          });
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-15",
            items: [
              {
                rank: 2,
                url: "https://detail.example.com/alpha",
                domain: "detail.example.com",
                title: "Alpha",
              },
            ],
            features: ["featured_snippet"],
            fetchedAt: new Date("2026-07-15T04:00:00.000Z"),
          });

          // GSC overlay: matched by normalized keyword text within this project.
          const keywordQuery = await makeKeywordQuery({
            projectId: project.id,
            query: "alpha keyword",
            normalizedQuery: "alpha keyword",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
          });

          // Outside both windows entirely (before since56 = 2026-05-20) — must
          // not affect gscClicks or gscClicksChangePercent at all.
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-05-19",
            query: keywordQuery.query,
            clicks: 999,
            impressions: 999,
            position: 1,
          });
          // On the since56 boundary (prior window: since56 <= date < since28).
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-05-20",
            query: keywordQuery.query,
            clicks: 4,
            impressions: 40,
            position: 9,
          });
          // One day before the since28 boundary (still prior).
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-06-16",
            query: keywordQuery.query,
            clicks: 6,
            impressions: 60,
            position: 9,
          });
          // On the since28 boundary itself (recent window: date >= since28).
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-06-17",
            query: keywordQuery.query,
            clicks: 10,
            impressions: 100,
            position: 2,
          });
          // Well inside the recent window.
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-07-05",
            query: keywordQuery.query,
            clicks: 5,
            impressions: 50,
            position: 4,
          });

          await mockSession(owner.id);
          // No startDate/endDate query -> the endpoint falls back to
          // getProjectPerformanceDefaultDateRange(), which under the pinned
          // FIXED_NOW resolves to [2026-04-16, 2026-07-15] — wide enough to
          // include all 3 ranking rows below, same set the old fixed
          // "last 90 rows" fetch would have returned.
          const result = await callEndpoint<Record<string, unknown>>(handler, {
            params: { cuid: project.cuid, id: tracked.cuid },
          });

          // Hand-check recentRows = 06-17 + 07-05: gscClicks = 10+5 = 15.
          // weightedPosition = 2*100 + 4*50 = 400; totalImpressions = 150 ->
          // gscAvgPosition = 400/150 = 2.6667 -> rounds to 2.67.
          expect(result.gscClicks).toBe(15);
          expect(result.gscAvgPosition).toBe(2.67);
          // priorRows = 05-20 + 06-16: priorClicks = 4+6 = 10.
          // change% = round(((15-10)/10)*1000)/10 = 50.
          expect(result.gscClicksChangePercent).toBe(50);

          // Rank aggregation hand-check. avgPosition now rounds to 1 decimal
          // (shared/utils/serp-position.ts avgPosition()) — was 2 decimals
          // (3.33) before the SERP UI overhaul standardized every "average of
          // ranked keywords" call site on 1dp.
          expect(result.position).toBe(2);
          expect(result.bestPosition).toBe(2);
          expect(result.worstPosition).toBe(5);
          expect(result.avgPosition).toBe(3.3);
          expect(result.change).toBe(1);
          // Comparison window (previous ~91 days ending 2026-04-15) has no
          // ranking rows at all -> comparisonAgg.avgPosition is null -> delta
          // is null rather than a misleading number.
          expect(result.avgPositionDelta).toBeNull();

          expect(result).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for a tracked keyword owned by a different user's project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "detail-owner-2" });
        const other = await makeUser({ id: "detail-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-detail-guarded",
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

        // Non-vacuous: dropping the `eq(projects.userId, session.user.id)`
        // clause would resolve the owner's project (and this tracked keyword)
        // for the intruder session instead of 404ing.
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
