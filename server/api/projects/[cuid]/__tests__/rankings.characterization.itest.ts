// This test freezes server/api/projects/[cuid]/rankings.get.ts's current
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

describeIntegration("GET /api/projects/:cuid/rankings characterization", () => {
  let handler: typeof import("#server/api/projects/[cuid]/rankings.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/rankings.get"))
      .default;
  });

  it("matches the committed response contract", async () => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

    try {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "rankings-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-rankings",
          name: "Rankings Project",
          rootUrl: "https://rankings.example.com",
        });

        // alpha: measured twice, own domain ranks #2 today (was #5 yesterday) ->
        // change = +3 (improved). Top3.
        const alphaUnit = await makeSerpKeyword({
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
        });
        const alphaTracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: alphaUnit.id,
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
          createdAt: new Date("2026-07-01T00:00:00.000Z"),
        });
        await makeSerpRanking({
          serpKeywordId: alphaUnit.id,
          date: "2026-07-14",
          items: [
            {
              rank: 5,
              url: "https://rankings.example.com/alpha",
              domain: "rankings.example.com",
              title: "Alpha",
            },
            {
              rank: 1,
              url: "https://other.example.com/x",
              domain: "other.example.com",
              title: "Other",
            },
          ],
          fetchedAt: new Date("2026-07-14T03:00:00.000Z"),
        });
        await makeSerpRanking({
          serpKeywordId: alphaUnit.id,
          date: "2026-07-15",
          items: [
            {
              rank: 2,
              url: "https://rankings.example.com/alpha",
              domain: "rankings.example.com",
              title: "Alpha",
            },
            {
              rank: 1,
              url: "https://other.example.com/x",
              domain: "other.example.com",
              title: "Other",
            },
          ],
          features: ["featured_snippet"],
          fetchedAt: new Date("2026-07-15T03:00:00.000Z"),
        });
        await makeKeywordSearchVolume({
          normalizedKeyword: "alpha keyword",
          searchVolume: 1200,
        });

        // beta: measured once only, own domain unranked (not in top-100) ->
        // position null, change null, pending false (has a measurement, just
        // no rank).
        const betaUnit = await makeSerpKeyword({
          keyword: "beta keyword",
          normalizedKeyword: "beta keyword",
        });
        const betaTracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: betaUnit.id,
          keyword: "beta keyword",
          normalizedKeyword: "beta keyword",
          createdAt: new Date("2026-07-02T00:00:00.000Z"),
        });
        await makeSerpRanking({
          serpKeywordId: betaUnit.id,
          date: "2026-07-15",
          items: [
            {
              rank: 1,
              url: "https://other.example.com/y",
              domain: "other.example.com",
              title: "Other Y",
            },
          ],
          fetchedAt: new Date("2026-07-15T03:00:00.000Z"),
        });

        // gamma: tracked but never measured yet -> pending true, position null.
        const gammaUnit = await makeSerpKeyword({
          keyword: "gamma keyword",
          normalizedKeyword: "gamma keyword",
        });
        const gammaTracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: gammaUnit.id,
          keyword: "gamma keyword",
          normalizedKeyword: "gamma keyword",
          createdAt: new Date("2026-07-03T00:00:00.000Z"),
        });

        await mockSession(owner.id);
        const result = await callEndpoint<Record<string, unknown>>(handler, {
          params: { cuid: project.cuid },
        });

        const sortByCuid = <T extends { id: string }>(rows: T[]) =>
          [...rows].sort((a, b) => a.id.localeCompare(b.id));

        const normalized = {
          ...result,
          keywords: sortByCuid(result.keywords as Array<{ id: string }>),
        };

        // Hand-check: avgPosition over the two ranked keywords (alpha=2,
        // beta=null-not counted) -> only alpha counts (2) since beta is
        // unranked, so avgPosition = 2, rankingCount = 1, top3 = 1, top10 = 1,
        // improved = 1 (alpha's change is +3 > 0), declined = 0.
        expect((result.summary as Record<string, unknown>).avgPosition).toBe(2);
        expect((result.summary as Record<string, unknown>).rankingCount).toBe(
          1,
        );
        expect((result.summary as Record<string, unknown>).trackedCount).toBe(
          3,
        );

        expect(
          [alphaTracked.cuid, betaTracked.cuid, gammaTracked.cuid].sort(),
        ).toEqual(
          sortByCuid(result.keywords as Array<{ id: string }>).map((k) => k.id),
        );

        expect(normalized).toMatchSnapshot();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns 404 for a project owned by a different user", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "rankings-owner-2" });
      const other = await makeUser({ id: "rankings-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-rankings-guarded",
      });

      // Non-vacuous: dropping the `eq(projects.userId, session.user.id)`
      // clause from rankings.get.ts would resolve the owner's project instead
      // of 404ing for this intruder session.
      await mockSession(other.id);

      await expect(
        callEndpoint(handler, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
