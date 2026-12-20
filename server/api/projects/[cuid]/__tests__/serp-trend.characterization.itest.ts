// This test freezes server/api/projects/[cuid]/serp-trend.get.ts's current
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
  FIXED_NOW,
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

// getProjectSerpTrend computes `since` from a bare `new Date()`, not from a
// query param — pinning the clock to FIXED_NOW (2026-07-15) is the only way
// to make the `days` window boundary deterministic.
describeIntegration(
  "GET /api/projects/:cuid/serp-trend characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/serp-trend.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/projects/[cuid]/serp-trend.get"))
        .default;
    });

    it("matches the committed response contract for the default 90-day window", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "trend-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-trend",
            rootUrl: "https://trend.example.com",
          });

          const alphaUnit = await makeSerpKeyword({
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: alphaUnit.id,
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
            active: true,
          });
          const betaUnit = await makeSerpKeyword({
            keyword: "beta keyword",
            normalizedKeyword: "beta keyword",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: betaUnit.id,
            keyword: "beta keyword",
            normalizedKeyword: "beta keyword",
            active: true,
          });
          // inactive keyword — getProjectSerpTrend only considers active tracked
          // keywords, so its ranking must never affect the trend below.
          const gammaUnit = await makeSerpKeyword({
            keyword: "gamma keyword",
            normalizedKeyword: "gamma keyword",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: gammaUnit.id,
            keyword: "gamma keyword",
            normalizedKeyword: "gamma keyword",
            active: false,
          });
          await makeSerpRanking({
            serpKeywordId: gammaUnit.id,
            date: "2026-07-15",
            items: [
              {
                rank: 1,
                url: "https://trend.example.com/gamma",
                domain: "trend.example.com",
                title: "Gamma",
              },
            ],
          });

          // 2026-07-15 minus 90 days = 2026-04-16 (the `since` boundary). One row
          // exactly on the boundary (included, gte) and one row one day before it
          // (excluded) — both for alpha, so the exclusion is visible in the trend.
          await makeSerpRanking({
            serpKeywordId: alphaUnit.id,
            date: "2026-04-15",
            items: [
              {
                rank: 3,
                url: "https://trend.example.com/alpha",
                domain: "trend.example.com",
                title: "Alpha",
              },
            ],
          });
          await makeSerpRanking({
            serpKeywordId: alphaUnit.id,
            date: "2026-04-16",
            items: [
              {
                rank: 2,
                url: "https://trend.example.com/alpha",
                domain: "trend.example.com",
                title: "Alpha",
              },
            ],
          });

          // A later day with both alpha (top3) and beta (top10 only, rank 8) ->
          // exercises avgPosition and the pagesTop3/pagesTop10 distinct-url count.
          await makeSerpRanking({
            serpKeywordId: alphaUnit.id,
            date: "2026-07-10",
            items: [
              {
                rank: 1,
                url: "https://trend.example.com/alpha",
                domain: "trend.example.com",
                title: "Alpha",
              },
            ],
          });
          await makeSerpRanking({
            serpKeywordId: betaUnit.id,
            date: "2026-07-10",
            items: [
              {
                rank: 8,
                url: "https://trend.example.com/beta",
                domain: "trend.example.com",
                title: "Beta",
              },
            ],
          });
          // beta unranked on 2026-07-12 (own domain absent from the top-100) ->
          // still counts toward trackedCount that day, not rankingCount. alpha is
          // weekly (the default) and counts there with its result of 07-10.
          await makeSerpRanking({
            serpKeywordId: betaUnit.id,
            date: "2026-07-12",
            items: [
              {
                rank: 1,
                url: "https://other.example.com/x",
                domain: "other.example.com",
                title: "Other",
              },
            ],
          });

          await mockSession(owner.id);
          const result = await callEndpoint<Record<string, unknown>>(handler, {
            params: { cuid: project.cuid },
          });

          const trend = (result as { trend: Array<Record<string, unknown>> })
            .trend;
          const sorted = [...trend].sort((a, b) =>
            String(a.date).localeCompare(String(b.date)),
          );

          // Hand-check: 2026-04-15 must be absent (outside the 90-day window);
          // 2026-04-16 present with trackedCount=1 (only alpha measured that
          // day), rankingCount=1, avgPosition=2, top3=1 (rank<=3), top10=1.
          const boundaryDay = sorted.find((d) => d.date === "2026-04-15");
          const onBoundaryDay = sorted.find((d) => d.date === "2026-04-16");
          expect(boundaryDay).toBeUndefined();
          expect(onBoundaryDay).toMatchObject({
            trackedCount: 1,
            rankingCount: 1,
            avgPosition: 2,
            top3: 1,
            top10: 1,
          });

          // 2026-07-10: alpha rank1 + beta rank8 -> avgPosition = (1+8)/2 = 4.5,
          // top3 = 1 (alpha only), top10 = 2 (both), pagesTop3 = 1 distinct url,
          // pagesTop10 = 2 distinct urls.
          const mixedDay = sorted.find((d) => d.date === "2026-07-10");
          expect(mixedDay).toMatchObject({
            trackedCount: 2,
            rankingCount: 2,
            avgPosition: 4.5,
            top3: 1,
            top10: 2,
            pagesTop3: 1,
            pagesTop10: 2,
          });

          expect(sorted.find((d) => d.date === "2026-07-12")).toMatchObject({
            trackedCount: 2,
            rankingCount: 1,
            avgPosition: 1,
          });

          expect({ trend: sorted }).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("matches the committed response contract for an explicit 7-day window", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "trend-owner-window" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-trend-window",
            rootUrl: "https://trend-window.example.com",
          });

          const unit = await makeSerpKeyword({
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit.id,
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
            active: true,
          });

          // Explicit [2026-07-08, 2026-07-15] window (bounded both sides, unlike
          // the old open-ended-above "since" query). One row just inside
          // (07-08), one row just outside/before it (07-07).
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-07",
            items: [
              {
                rank: 4,
                url: "https://trend-window.example.com/alpha",
                domain: "trend-window.example.com",
                title: "Alpha",
              },
            ],
          });
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-08",
            items: [
              {
                rank: 5,
                url: "https://trend-window.example.com/alpha",
                domain: "trend-window.example.com",
                title: "Alpha",
              },
            ],
          });

          await mockSession(owner.id);
          const result = await callEndpoint<Record<string, unknown>>(handler, {
            params: { cuid: project.cuid },
            query: { startDate: "2026-07-08", endDate: "2026-07-15" },
          });

          const trend = (result as { trend: Array<Record<string, unknown>> })
            .trend;
          expect(trend).toHaveLength(1);
          expect(trend[0]).toMatchObject({
            date: "2026-07-08",
            avgPosition: 5,
          });

          expect(result).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "trend-owner-2" });
        const other = await makeUser({ id: "trend-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-trend-guarded",
        });

        // Non-vacuous: requireProjectAccessForEvent's ownership `and(eq(cuid), eq(userId))`
        // filter, dropped, would resolve the owner's project for this intruder.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
