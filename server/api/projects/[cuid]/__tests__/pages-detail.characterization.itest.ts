// This test freezes server/api/projects/[cuid]/pages/[slug].get.ts's current
// response contract exactly as it behaves today, bugs included. A later move
// of this endpoint's queries onto the service layer must reproduce these
// snapshots byte-for-byte.

import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeCwvRun,
  makeDailyPage,
  makeDailyPageCountry,
  makeDailyQueryPage,
  makeGscProperty,
  makeKeywordQuery,
  makePage,
  makePageStateEvent,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeSitemapUrlMembershipEvent,
  makeTrackedKeyword,
  makeUnassignedKeywordPageDaily,
  makeUser,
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

// compare="previous" (the default) derives the comparison window as the
// equal-length period immediately preceding [startDate, endDate]: for this
// 10-day window that is 2026-06-21..2026-06-30.
const START_DATE = "2026-07-01";
const END_DATE = "2026-07-10";

const sortByQuery = (rows: Array<Record<string, unknown>>) =>
  [...rows].sort((a, b) => String(a.query).localeCompare(String(b.query)));

describeIntegration(
  "GET /api/projects/:cuid/pages/:slug characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/pages/[slug].get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/projects/[cuid]/pages/[slug].get"))
        .default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "page-detail-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-page-detail",
            rootUrl: "https://page-detail.example.com",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
            propertyUrl: "sc-domain:page-detail.example.com",
          });

          const page = await makePage({
            projectId: project.id,
            cuid: "test-page-detail-slug",
            url: "https://page-detail.example.com/main",
            firstSeenDate: "2026-01-01",
            statusCode: 200,
            lastStatusCheckAt: new Date("2026-07-05T00:00:00.000Z"),
          });

          await makeKeywordQuery({
            projectId: project.id,
            cuid: "test-kq-page-detail-alpha",
            query: "alpha keyword",
            normalizedQuery: "alpha keyword",
            firstSeenDate: "2026-06-01",
            lastSeenDate: "2026-07-09",
            targetPageId: page.id,
          });

          // Sitemap membership: two "added" events for this URL — the
          // endpoint picks the freshest by capturedAt.
          await makeSitemapUrlMembershipEvent({
            projectId: project.id,
            sitemapId: "sitemap-old",
            pageUrl: page.url,
            capturedAt: new Date("2026-02-01T00:00:00.000Z"),
          });
          await makeSitemapUrlMembershipEvent({
            projectId: project.id,
            sitemapId: "sitemap-current",
            pageUrl: page.url,
            capturedAt: new Date("2026-06-01T00:00:00.000Z"),
          });

          // Page status history: two events, newest first once sorted.
          await makePageStateEvent({
            pageId: page.id,
            projectId: project.id,
            capturedAt: new Date("2026-03-01T00:00:00.000Z"),
            statusCode: 200,
            finalUrl: page.url,
          });
          await makePageStateEvent({
            pageId: page.id,
            projectId: project.id,
            capturedAt: new Date("2026-06-15T00:00:00.000Z"),
            statusCode: 200,
            finalUrl: page.url,
            canonicalUrl: page.url,
          });

          // Trend rows: inside the query window, plus one on the comparison
          // window boundary — must not leak into the current-window totals.
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-07-02",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 10,
            impressions: 200,
            ctr: 0.05,
            position: 5,
          });
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-07-09",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 12,
            impressions: 210,
            ctr: 0.0571,
            position: 3,
          });
          // Comparison-window row (2026-06-21..2026-06-30).
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-06-25",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 4,
            impressions: 90,
            ctr: 0.0444,
            position: 8,
          });
          // Boundary: outside [startDate, endDate] and the comparison window
          // both — must not affect any total below.
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-06-01",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 999,
            impressions: 9999,
            ctr: 0.5,
            position: 1,
          });

          // Query-attribution rows for this page: current window on both
          // trend dates, plus a comparison-window row for the `change` calc.
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-07-02",
            query: "alpha keyword",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 10,
            impressions: 200,
            ctr: 0.05,
            position: 5,
          });
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-07-09",
            query: "alpha keyword",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 12,
            impressions: 210,
            ctr: 0.0571,
            position: 3,
          });
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-06-25",
            query: "alpha keyword",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 4,
            impressions: 90,
            ctr: 0.0444,
            position: 8,
          });

          // Unassigned-keyword attribution for the same page, current window
          // only — surfaces as a synthetic "Nicht zugeordnet" query row.
          await makeUnassignedKeywordPageDaily({
            projectId: project.id,
            propertyId: property.id,
            date: "2026-07-05",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 6,
            impressions: 80,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            queries: Array<Record<string, unknown>>;
            [key: string]: unknown;
          }>(handler, {
            params: { cuid: project.cuid, slug: page.cuid },
            query: { startDate: START_DATE, endDate: END_DATE },
          });

          const normalized = {
            ...result,
            queries: sortByQuery(result.queries),
          };

          expect(normalized).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    // RE-RECORDED (spec 6.3 finding 3) — same finding as
    // queries-detail.characterization.itest.ts. The attribution still is not
    // country-scoped and cannot be (no country column exists on
    // `gsc_daily_query_page`), but the response now declares that with
    // `queryAttributionCountryScope: "all"` beside the requested country, so
    // the screen stops presenting filtered and unfiltered halves as one view.
    it("reports its query attribution as all-country when a country filter is set", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "page-detail-owner-country" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-page-detail-country",
            rootUrl: "https://page-detail-country.example.com",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
            propertyUrl: "sc-domain:page-detail-country.example.com",
          });
          const page = await makePage({
            projectId: project.id,
            cuid: "test-page-detail-country",
            url: "https://page-detail-country.example.com/main",
            firstSeenDate: "2026-01-01",
            statusCode: 200,
          });

          await makeDailyPageCountry({
            propertyId: property.id,
            date: "2026-07-02",
            pageUrl: page.url,
            pageId: page.id,
            country: "deu",
            clicks: 6,
            impressions: 100,
            ctr: 0.06,
            position: 4,
          });
          await makeDailyPageCountry({
            propertyId: property.id,
            date: "2026-07-02",
            pageUrl: page.url,
            pageId: page.id,
            country: "usa",
            clicks: 500,
            impressions: 5000,
            ctr: 0.1,
            position: 1,
          });
          // Not country-scoped in the endpoint, so this "usa"-heavy query
          // attribution row still shows up in `queries` below.
          await makeDailyQueryPage({
            propertyId: property.id,
            date: "2026-07-02",
            query: "alpha keyword",
            pageUrl: page.url,
            pageId: page.id,
            clicks: 506,
            impressions: 5100,
            ctr: 0.0992,
            position: 1.03,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<Record<string, unknown>>(handler, {
            params: { cuid: project.cuid, slug: page.cuid },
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

    it("includes the page's latest successful CWV run, or null when none exists", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "page-detail-cwv-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-page-detail-cwv",
          rootUrl: "https://page-detail-cwv.example.com",
        });
        const pageWithCwv = await makePage({
          projectId: project.id,
          cuid: "test-page-detail-cwv-with",
          url: "https://page-detail-cwv.example.com/with-cwv",
          firstSeenDate: "2026-01-01",
          statusCode: 200,
        });
        const pageWithoutCwv = await makePage({
          projectId: project.id,
          cuid: "test-page-detail-cwv-without",
          url: "https://page-detail-cwv.example.com/without-cwv",
          firstSeenDate: "2026-01-01",
          statusCode: 200,
        });

        // Older run, then the latest — the endpoint must pick the newest.
        await makeCwvRun({
          pageId: pageWithCwv.id,
          projectId: project.id,
          capturedAt: new Date("2026-06-01T00:00:00.000Z"),
          lcp: 5,
          inp: 600,
          cls: 0.4,
        });
        await makeCwvRun({
          pageId: pageWithCwv.id,
          projectId: project.id,
          capturedAt: new Date("2026-07-01T00:00:00.000Z"),
          lcp: 1.8,
          inp: 150,
          cls: 0.05,
        });

        await mockSession(owner.id);

        const withCwv = await callEndpoint<{ cwv: unknown }>(handler, {
          params: { cuid: project.cuid, slug: pageWithCwv.cuid },
          query: { startDate: START_DATE, endDate: END_DATE },
        });
        expect(withCwv.cwv).toEqual({
          lcp: { value: 1.8, status: "good" },
          // The run stores a lab INP of 150; it is not reported.
          inp: null,
          cls: { value: 0.05, status: "good" },
          capturedAt: "2026-07-01T00:00:00.000Z",
          device: "mobile",
        });

        const withoutCwv = await callEndpoint<{ cwv: unknown }>(handler, {
          params: { cuid: project.cuid, slug: pageWithoutCwv.cuid },
          query: { startDate: START_DATE, endDate: END_DATE },
        });
        expect(withoutCwv.cwv).toBeNull();
      });
    });

    it("includes tracked keywords whose target or ranking URL matches this page, excluding other pages'", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "page-detail-serp-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-page-detail-serp",
          rootUrl: "https://page-detail-serp.example.com",
        });
        const page = await makePage({
          projectId: project.id,
          cuid: "test-page-detail-serp-target",
          url: "https://page-detail-serp.example.com/target",
          firstSeenDate: "2026-01-01",
          statusCode: 200,
        });
        const otherPage = await makePage({
          projectId: project.id,
          cuid: "test-page-detail-serp-other",
          url: "https://page-detail-serp.example.com/other",
          firstSeenDate: "2026-01-01",
          statusCode: 200,
        });

        // Matches via targetPageUrl, no live ranking data.
        const targetSerpKeyword = await makeSerpKeyword({
          keyword: "target keyword",
          normalizedKeyword: "target keyword",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: targetSerpKeyword.id,
          keyword: "target keyword",
          normalizedKeyword: "target keyword",
          cuid: "test-tk-target",
          targetPageUrl: page.url,
        });

        // Matches via rankingUrl (own-domain top-100 item), no targetPageUrl set.
        const rankingSerpKeyword = await makeSerpKeyword({
          keyword: "ranking keyword",
          normalizedKeyword: "ranking keyword",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: rankingSerpKeyword.id,
          keyword: "ranking keyword",
          normalizedKeyword: "ranking keyword",
          cuid: "test-tk-ranking",
        });
        await makeSerpRanking({
          serpKeywordId: rankingSerpKeyword.id,
          date: "2026-07-09",
          items: [
            {
              rank: 4,
              url: page.url,
              domain: "page-detail-serp.example.com",
              title: "Target page",
            },
          ],
        });

        // Targets a different page entirely — must not leak into this page's list.
        const otherSerpKeyword = await makeSerpKeyword({
          keyword: "other keyword",
          normalizedKeyword: "other keyword",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: otherSerpKeyword.id,
          keyword: "other keyword",
          normalizedKeyword: "other keyword",
          cuid: "test-tk-other",
          targetPageUrl: otherPage.url,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          serpKeywords: Array<{ keyword: string }>;
        }>(handler, {
          params: { cuid: project.cuid, slug: page.cuid },
          query: { startDate: START_DATE, endDate: END_DATE },
        });

        const keywords = result.serpKeywords.map((k) => k.keyword).sort();
        expect(keywords).toEqual(["ranking keyword", "target keyword"]);
      });
    });

    it("returns 404 for a slug that does not belong to the project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "page-detail-owner-2" });
        const other = await makeUser({ id: "page-detail-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-page-detail-guarded",
        });
        const page = await makePage({
          projectId: project.id,
          cuid: "test-page-detail-guarded",
          url: "https://page-detail-guarded.example.com/main",
        });

        // Non-vacuous: this asserts against the *project* ownership check —
        // even though `pageRecord` is looked up by cuid across the whole
        // `pages` table filtered by projectId, an intruder with no access to
        // the project must still be rejected before the page lookup runs.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid, slug: page.cuid },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("returns 404 for a slug with no matching page in the project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "page-detail-owner-3" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-page-detail-missing-slug",
        });

        await mockSession(owner.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid, slug: "no-such-page" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
