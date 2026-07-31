// This test freezes server/api/projects/[cuid]/queries/[query].get.ts's
// current response contract exactly as it behaves today, bugs included. A
// later move of this endpoint's queries onto the service layer must
// reproduce these snapshots byte-for-byte.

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
  makeUnassignedKeywordPageDaily,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// compare="previous" (the default) derives the comparison window as the
// equal-length period immediately preceding [startDate, endDate]: for this
// 10-day window that is 2026-06-21..2026-06-30.
const START_DATE = "2026-07-01";
const END_DATE = "2026-07-10";

describeIntegration(
  "GET /api/projects/:cuid/queries/:query characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/queries/[query].get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/queries/[query].get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "query-detail-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-query-detail",
            rootUrl: "https://query-detail.example.com",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
            propertyUrl: "sc-domain:query-detail.example.com",
          });

          const targetPage = await makePage({
            projectId: project.id,
            cuid: "test-page-detail-target",
            url: "https://query-detail.example.com/target-page",
            firstSeenDate: "2026-01-01",
          });
          // A page that ranked for this query only in the past (inside the
          // 90-day historical lookback, but before startDate) — exercises
          // historicalPages.
          const oldPage = await makePage({
            projectId: project.id,
            cuid: "test-page-detail-old",
            url: "https://query-detail.example.com/old-page",
            firstSeenDate: "2025-01-01",
          });

          await makeKeywordQuery({
            projectId: project.id,
            cuid: "test-kq-detail-alpha",
            query: "alpha keyword",
            normalizedQuery: "alpha keyword",
            firstSeenDate: "2026-06-01",
            lastSeenDate: "2026-07-09",
            targetPageId: targetPage.id,
          });

          // Trend rows: inside the query window, on both sides of nothing in
          // particular (this endpoint has no recent/previous split within
          // the window itself — only window vs. comparison window).
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-07-02",
            query: "alpha keyword",
            clicks: 10,
            impressions: 200,
            ctr: 0.05,
            position: 3,
          });
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-07-09",
            query: "alpha keyword",
            clicks: 15,
            impressions: 220,
            ctr: 0.0682,
            position: 2,
          });
          // Boundary: outside [startDate, endDate] entirely — must not
          // affect the trend/deltas above.
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-07-11",
            query: "alpha keyword",
            clicks: 999,
            impressions: 9999,
            ctr: 0.5,
            position: 1,
          });

          // Comparison-window row (2026-06-21..2026-06-30).
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-06-25",
            query: "alpha keyword",
            clicks: 5,
            impressions: 100,
            ctr: 0.05,
            position: 6,
          });

          // Ranking-page rows for the current window: both on the target
          // page, matching its identity by pageId.
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-07-02",
            query: "alpha keyword",
            pageUrl: "https://query-detail.example.com/target-page",
            pageId: targetPage.id,
            clicks: 10,
            impressions: 200,
            ctr: 0.05,
            position: 3,
          });
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-07-09",
            query: "alpha keyword",
            pageUrl: "https://query-detail.example.com/target-page",
            pageId: targetPage.id,
            clicks: 15,
            impressions: 220,
            ctr: 0.0682,
            position: 2,
          });
          // Comparison-window ranking-page row, same page.
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-06-25",
            query: "alpha keyword",
            pageUrl: "https://query-detail.example.com/target-page",
            pageId: targetPage.id,
            clicks: 5,
            impressions: 100,
            ctr: 0.05,
            position: 6,
          });

          // Historical ranking-page row: within the 90-day lookback
          // (subtractDaysIso("2026-07-01", 90) ~= "2026-04-02") but before
          // startDate, and for a page with no row in the current window.
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-05-01",
            query: "alpha keyword",
            pageUrl: "https://query-detail.example.com/old-page",
            pageId: oldPage.id,
            clicks: 20,
            impressions: 300,
            ctr: 0.0667,
            position: 10,
          });
          // Boundary: before the 90-day lookback window — must not appear in
          // historicalPages.
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-01-01",
            query: "alpha keyword",
            pageUrl: "https://query-detail.example.com/ancient-page",
            clicks: 12345,
            impressions: 99999,
            ctr: 0.5,
            position: 1,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<Record<string, unknown>>(handler, {
            params: { cuid: project.cuid, query: "alpha keyword" },
            query: { startDate: START_DATE, endDate: END_DATE },
          });

          expect(result).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    // RE-RECORDED (spec 6.3 finding 3). The ranking pages still are not
    // country-scoped, and cannot be: `gsc_daily_query_page` has no country
    // column and GSC's query x page x country cross-section is never synced,
    // so there is nothing to filter on. Syncing that dimension is a separate,
    // costed decision.
    //
    // What changed is that the response now SAYS so, via
    // `pageAttributionCountryScope: "all"` next to the country actually
    // requested — so the screen can label the table instead of showing
    // country-filtered trend metrics beside all-country page attribution and
    // presenting the two as one view. That was the user-visible harm.
    it("reports its ranking pages as all-country when a country filter is set", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "query-detail-owner-country" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-query-detail-country",
            rootUrl: "https://query-detail-country.example.com",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
            propertyUrl: "sc-domain:query-detail-country.example.com",
          });
          const page = await makePage({
            projectId: project.id,
            cuid: "test-page-detail-country",
            url: "https://query-detail-country.example.com/page",
            firstSeenDate: "2026-01-01",
          });

          // Trend: only "deu" rows should count toward clicks/impressions.
          await makeDailyQueryCountry({
            propertyId: property.id,
            date: "2026-07-02",
            query: "alpha keyword",
            country: "deu",
            clicks: 6,
            impressions: 100,
            ctr: 0.06,
            position: 4,
          });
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
          // Ranking-page row: not country-scoped in the endpoint, so this
          // "usa"-only click volume still ends up inside `pages` below.
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-07-02",
            query: "alpha keyword",
            pageUrl: "https://query-detail-country.example.com/page",
            pageId: page.id,
            clicks: 506,
            impressions: 5100,
            ctr: 0.0992,
            position: 1.03,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<Record<string, unknown>>(handler, {
            params: { cuid: project.cuid, query: "alpha keyword" },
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

    // RE-RECORDED (spec 6.3 finding 4). The snapshot used to freeze
    // `trend: [{clicks: "8"}, {clicks: "4"}]` — STRINGS, in a field the
    // response type declares as `number`. `clicks` is an `integer` column, but
    // `SUM()` over an integer returns `bigint` and postgres-js maps a bigint to
    // a string, and `dailyClicksTrendByDateRange`'s rows went into the trend
    // buckets uncoerced. The same window with no rows would have produced a
    // numeric `0`. The repository normalizes with `.mapWith(Number)` now (the
    // same fix as finding 1 in gsc-daily.repo.ts), so the snapshot records
    // numbers. Only this branch was affected: the assigned-keyword trend comes
    // from gsc-daily-query.repo.ts, whose callers coerce.
    it("matches the committed response contract for the synthetic unassigned keyword", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "query-detail-owner-unassigned" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-query-detail-unassigned",
            rootUrl: "https://query-detail-unassigned.example.com",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
            propertyUrl: "sc-domain:query-detail-unassigned.example.com",
          });
          const page = await makePage({
            projectId: project.id,
            cuid: "test-page-unassigned-driver",
            url: "https://query-detail-unassigned.example.com/page",
            firstSeenDate: "2026-01-01",
          });

          await makeUnassignedKeywordDaily({
            projectId: project.id,
            propertyId: property.id,
            date: "2026-07-02",
            clicks: 8,
            impressions: 90,
          });
          await makeUnassignedKeywordDaily({
            projectId: project.id,
            propertyId: property.id,
            date: "2026-07-09",
            clicks: 4,
            impressions: 60,
          });
          await makeUnassignedKeywordPageDaily({
            projectId: project.id,
            propertyId: property.id,
            date: "2026-07-02",
            pageUrl: "https://query-detail-unassigned.example.com/page",
            pageId: page.id,
            clicks: 8,
            impressions: 90,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<Record<string, unknown>>(handler, {
            params: {
              cuid: project.cuid,
              query: "Nicht zugeordnet",
            },
            query: { startDate: START_DATE, endDate: END_DATE },
          });

          expect(result).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "query-detail-owner-2" });
        const other = await makeUser({ id: "query-detail-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-query-detail-guarded",
        });

        // Non-vacuous: removing the `eq(projects.userId, session.user.id)`
        // clause would let this resolve instead of throwing.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid, query: "alpha keyword" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
