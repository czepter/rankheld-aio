// This test freezes server/api/projects/[cuid]/overview.get.ts's current
// response contract exactly as it behaves today, bugs included. Task 4 of
// the sub-project 2 plan moves this endpoint's queries onto the service
// layer; this snapshot is the gate that move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { pages } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeDaily,
  makeDailyPage,
  makeDailyQuery,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// Explicit query window, independent of the endpoint's own "3 months back
// from today" default so the fixture dates below are unambiguous. compare
// defaults to "previous" when `compare` is omitted from the query string.
const START_DATE = "2026-07-01";
const END_DATE = "2026-07-10";

describeIntegration("GET /api/projects/:cuid/overview characterization", () => {
  let handler: typeof import("#server/api/projects/[cuid]/overview.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/overview.get"))
      .default;
  });

  it("matches the committed response contract", async () => {
    // The endpoint's calculateTrendWindows() computes "recent 7 days" /
    // "previous 7 days" from a bare `new Date()` call — not from the query's
    // startDate/endDate, and not injectable. Pinning only the Date
    // constructor keeps that internal "now" equal to FIXED_NOW forever, so
    // the recentSince/previousSince split (and therefore each query/page's
    // `change` field) cannot drift with the real wall clock.
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

    try {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "overview-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-overview",
          name: "Overview Project",
          rootUrl: "https://overview.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
          propertyUrl: "sc-domain:overview.example.com",
          lastSyncAt: new Date("2026-07-10T03:00:00.000Z"),
          lastSyncStatus: "completed",
        });

        // gsc_daily: three rows inside the query window (2026-07-01..10),
        // two rows inside the "previous" comparison window the endpoint
        // derives from it (2026-06-21..30), and one row well outside both —
        // the boundary case — that must not affect any total below.
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-02",
          clicks: 10,
          impressions: 200,
          ctr: 0.05,
          position: 5,
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-05",
          clicks: 20,
          impressions: 300,
          ctr: 0.0667,
          position: 4,
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-09",
          clicks: 15,
          impressions: 250,
          ctr: 0.06,
          position: 6,
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-06-22",
          clicks: 5,
          impressions: 100,
          ctr: 0.05,
          position: 8,
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-06-28",
          clicks: 5,
          impressions: 100,
          ctr: 0.05,
          position: 8,
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-06-15",
          clicks: 999,
          impressions: 9999,
          ctr: 0.5,
          position: 1,
        });

        // gsc_daily_query: four distinct queries inside the window, split
        // across the recent/previous 7-day halves (2026-07-08 is the
        // recentSince boundary), plus one query entirely outside the window.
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
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-04",
          query: "gamma keyword",
          clicks: 3,
          impressions: 70,
          ctr: 0.0429,
          position: 8,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-06",
          query: "delta keyword",
          clicks: 2,
          impressions: 60,
          ctr: 0.0333,
          position: 15,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-06-15",
          query: "epsilon keyword outside window",
          clicks: 50,
          impressions: 500,
          ctr: 0.1,
          position: 1,
        });

        // gsc_daily_page: three distinct pages inside the window, plus one
        // page after endDate — the boundary case for this table.
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-02",
          pageUrl: "https://overview.example.com/alpha",
          clicks: 7,
          impressions: 110,
          ctr: 0.0636,
          position: 1,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-09",
          pageUrl: "https://overview.example.com/alpha",
          clicks: 9,
          impressions: 140,
          ctr: 0.0643,
          position: 1.5,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-05",
          pageUrl: "https://overview.example.com/beta",
          clicks: 4,
          impressions: 90,
          ctr: 0.0444,
          position: 5,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-07",
          pageUrl: "https://overview.example.com/gamma",
          clicks: 1,
          impressions: 30,
          ctr: 0.0333,
          position: 20,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-08-01",
          pageUrl: "https://overview.example.com/zeta-outside-window",
          clicks: 100,
          impressions: 1000,
          ctr: 0.1,
          position: 1,
        });

        // topPages only surfaces a gsc_daily_page row once it matches a row
        // in the `pages` table by URL (see aggregateProjectPages in
        // #server/utils/project-pages) — without this, every page above
        // would silently vanish from topPages despite having clicks. Seed
        // identities for three of the four pageUrls above (not the
        // out-of-window "zeta" one) with a firstSeenDate well before the
        // query window so newPages/newPagesTotal stay 0.
        //
        // ADDITIVE (spec 6.3 finding 2): `unattributedPageClicks` reports what
        // that vanishing costs. It is 0 in this snapshot, and deliberately so —
        // "zeta" is the one pageUrl without an identity, but its row is dated
        // outside the query window, so it never reaches the aggregation to be
        // dropped. The non-zero case is pinned on the pages endpoint instead
        // (pages.characterization.itest.ts seeds an in-window orphan).
        await db.insert(pages).values([
          {
            projectId: project.id,
            cuid: "test-page-alpha",
            url: "https://overview.example.com/alpha",
            title: "Alpha Page",
            firstSeenDate: "2026-01-01",
            statusCode: 200,
          },
          {
            projectId: project.id,
            cuid: "test-page-beta",
            url: "https://overview.example.com/beta",
            title: "Beta Page",
            firstSeenDate: "2026-01-01",
            statusCode: 200,
          },
          {
            projectId: project.id,
            cuid: "test-page-gamma",
            url: "https://overview.example.com/gamma",
            title: "Gamma Page",
            firstSeenDate: "2026-01-01",
            statusCode: 200,
          },
        ]);

        await mockSession(owner.id);
        const result = await callEndpoint<Record<string, unknown>>(handler, {
          params: { cuid: project.cuid },
          query: { startDate: START_DATE, endDate: END_DATE },
        });

        const sortByKey = (
          rows: Array<Record<string, unknown>>,
          key: string,
        ) =>
          [...rows].sort((a, b) =>
            String(a[key]).localeCompare(String(b[key])),
          );

        const normalized = {
          ...result,
          trend: sortByKey(
            result.trend as Array<Record<string, unknown>>,
            "date",
          ),
          topQueries: sortByKey(
            result.topQueries as Array<Record<string, unknown>>,
            "query",
          ),
          topPages: sortByKey(
            result.topPages as Array<Record<string, unknown>>,
            "url",
          ),
        };

        expect(normalized).toMatchSnapshot();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns 404 for a project owned by a different user", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "overview-owner-2" });
      const other = await makeUser({ id: "overview-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-overview-guarded",
      });

      // Non-vacuous: sabotaging the ownership check (e.g. dropping the
      // `eq(projects.userId, session.user.id)` clause) would make this
      // resolve with the owner's data instead of throwing. Verified by hand
      // during development — the assertion below fails if that clause is
      // removed.
      await mockSession(other.id);

      await expect(
        callEndpoint(handler, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
