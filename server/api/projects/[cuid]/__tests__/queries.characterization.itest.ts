// This test freezes server/api/projects/[cuid]/queries.get.ts's current
// response contract exactly as it behaves today, bugs included. A later move
// of this endpoint's queries onto the service layer must reproduce these
// snapshots byte-for-byte.
//
// This endpoint also calls into server/services/performance/target-pages.ts's
// computeKeywordTargetStatus (sub-project 3, Task 6) — this test seeds enough
// keyword-target-page state (one query with a real target page, one with a
// target URL but no matching page row, one with neither) to exercise that
// code path without modifying it.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeDailyQuery,
  makeDailyQueryCountry,
  makeDailyQueryPage,
  makeGscProperty,
  makeKeywordQuery,
  makePage,
  makeProject,
  makeUnassignedKeywordDaily,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// Explicit query window. FIXED_NOW (2026-07-15T12:00:00Z) pins the endpoint's
// bare `new Date()` calls that derive sevenDaysAgo=2026-07-08 /
// fourteenDaysAgo=2026-07-01 in UTC — both fall inside this window, so the
// recentPosition/previousPosition (and therefore `change`) split is exercised.
const START_DATE = "2026-07-01";
const END_DATE = "2026-07-10";

const sortByQuery = (rows: Array<Record<string, unknown>>) =>
  [...rows].sort((a, b) => String(a.query).localeCompare(String(b.query)));

describeIntegration("GET /api/projects/:cuid/queries characterization", () => {
  let handler: typeof import("#server/api/projects/[cuid]/queries.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/queries.get")).default;
  });

  it("matches the committed response contract", async () => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

    try {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "queries-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-queries",
          rootUrl: "https://queries.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
          propertyUrl: "sc-domain:queries.example.com",
        });

        // Identity for "alpha keyword"'s target page, matched by ranking.
        const alphaTargetPage = await makePage({
          projectId: project.id,
          cuid: "test-page-alpha-target",
          url: "https://queries.example.com/alpha-page",
          firstSeenDate: "2026-01-01",
        });

        await makeKeywordQuery({
          projectId: project.id,
          cuid: "test-kq-alpha",
          query: "alpha keyword",
          normalizedQuery: "alpha keyword",
          firstSeenDate: "2026-06-01",
          lastSeenDate: "2026-07-09",
          targetPageId: alphaTargetPage.id,
        });
        // Target URL with no matching `pages` row — targetPage.id stays null.
        await makeKeywordQuery({
          projectId: project.id,
          cuid: "test-kq-beta",
          query: "beta keyword",
          normalizedQuery: "beta keyword",
          firstSeenDate: "2026-06-05",
          lastSeenDate: "2026-07-08",
          targetPageUrl: "https://queries.example.com/beta-target-untracked",
        });
        // "gamma keyword" deliberately has no keyword_queries row at all.

        // alpha keyword: rows on both sides of the sevenDaysAgo=2026-07-08
        // boundary, inside the window.
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-02",
          query: "alpha keyword",
          clicks: 6,
          impressions: 100,
          ctr: 0.06,
          position: 1,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-09",
          query: "alpha keyword",
          clicks: 10,
          impressions: 150,
          ctr: 0.0667,
          position: 1.2,
        });
        // beta keyword: one row before the boundary, one on it (>= counts as
        // recent).
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-03",
          query: "beta keyword",
          clicks: 4,
          impressions: 80,
          ctr: 0.05,
          position: 2.5,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-08",
          query: "beta keyword",
          clicks: 5,
          impressions: 90,
          ctr: 0.0556,
          position: 2,
        });
        // gamma keyword: only a previous-side row.
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-04",
          query: "gamma keyword",
          clicks: 3,
          impressions: 70,
          ctr: 0.0429,
          position: 8,
        });
        // Boundary case: entirely outside [startDate, endDate] — must not
        // appear in the response at all.
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-06-15",
          query: "outside keyword",
          clicks: 999,
          impressions: 9999,
          ctr: 0.5,
          position: 1,
        });

        // Ranking-page rows: alpha keyword ranks on its own target page (id
        // matches) -> targetStatus "ok". beta keyword ranks on a *different*
        // page than its target URL -> targetStatus "mismatch" (bestPage
        // exists but doesn't match). gamma keyword has no ranking-page row at
        // all and no keyword_queries row -> targetStatus "unset".
        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-02",
          query: "alpha keyword",
          pageUrl: "https://queries.example.com/alpha-page",
          pageId: alphaTargetPage.id,
          clicks: 6,
          impressions: 100,
          ctr: 0.06,
          position: 1,
        });
        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-09",
          query: "alpha keyword",
          pageUrl: "https://queries.example.com/alpha-page",
          pageId: alphaTargetPage.id,
          clicks: 10,
          impressions: 150,
          ctr: 0.0667,
          position: 1.2,
        });
        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-03",
          query: "beta keyword",
          pageUrl: "https://queries.example.com/beta-actual-ranking-page",
          clicks: 4,
          impressions: 80,
          ctr: 0.05,
          position: 5,
        });

        // Unassigned keywords: two rows inside the window, split across the
        // recent/previous boundary — clicks 7+3=10, impressions 60+40=100.
        await makeUnassignedKeywordDaily({
          projectId: project.id,
          propertyId: property.id,
          date: "2026-07-03",
          clicks: 7,
          impressions: 60,
        });
        await makeUnassignedKeywordDaily({
          projectId: project.id,
          propertyId: property.id,
          date: "2026-07-09",
          clicks: 3,
          impressions: 40,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          queries: Array<Record<string, unknown>>;
        }>(handler, {
          params: { cuid: project.cuid },
          query: { startDate: START_DATE, endDate: END_DATE },
        });

        expect({ queries: sortByQuery(result.queries) }).toMatchSnapshot();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("matches the committed response contract for a non-default country filter", async () => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

    try {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "queries-owner-country" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-queries-country",
          rootUrl: "https://queries-country.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
          propertyUrl: "sc-domain:queries-country.example.com",
        });

        await makeDailyQueryCountry({
          propertyId: property.id,
          date: "2026-07-02",
          query: "alpha keyword",
          country: "deu",
          clicks: 6,
          impressions: 100,
          ctr: 0.06,
          position: 3,
        });
        await makeDailyQueryCountry({
          propertyId: property.id,
          date: "2026-07-09",
          query: "alpha keyword",
          country: "deu",
          clicks: 10,
          impressions: 150,
          ctr: 0.0667,
          position: 2,
        });
        // Same window, different country — must not be counted when
        // filtering by "deu".
        await makeDailyQueryCountry({
          propertyId: property.id,
          date: "2026-07-02",
          query: "alpha keyword",
          country: "usa",
          clicks: 500,
          impressions: 5000,
          ctr: 0.1,
          position: 1,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<Record<string, unknown>>(handler, {
          params: { cuid: project.cuid },
          query: {
            startDate: START_DATE,
            endDate: END_DATE,
            country: "deu",
          },
        });

        expect(result).toMatchSnapshot();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks only queries first seen inside the period as new", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "queries-owner-new" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-queries-new",
      });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: owner.id,
      });

      for (const [query, firstSeenDate] of [
        ["old keyword", "2026-06-30"],
        ["new keyword", START_DATE],
      ] as const) {
        await makeKeywordQuery({
          projectId: project.id,
          cuid: `test-kq-${firstSeenDate}`,
          query,
          normalizedQuery: query,
          firstSeenDate,
          lastSeenDate: "2026-07-09",
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-09",
          query,
          clicks: 1,
          impressions: 10,
          ctr: 0.1,
          position: 3,
        });
      }

      await mockSession(owner.id);
      const flags = async (startDate: string) => {
        const result = await callEndpoint<{
          queries: Array<{ query: string; isNew: boolean }>;
        }>(handler, {
          params: { cuid: project.cuid },
          query: { startDate, endDate: END_DATE },
        });
        return Object.fromEntries(
          result.queries.map((q) => [q.query, q.isNew]),
        );
      };

      expect(await flags(START_DATE)).toEqual({
        "old keyword": false,
        "new keyword": true,
      });
      // No data from before the period: nothing can be called new.
      expect(await flags("2026-06-30")).toEqual({
        "old keyword": false,
        "new keyword": false,
      });
    });
  });

  it("returns 404 for a project owned by a different user", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "queries-owner-2" });
      const other = await makeUser({ id: "queries-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-queries-guarded",
      });

      // Non-vacuous: removing the `eq(projects.userId, session.user.id)`
      // clause would let this resolve instead of throwing.
      await mockSession(other.id);

      await expect(
        callEndpoint(handler, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
