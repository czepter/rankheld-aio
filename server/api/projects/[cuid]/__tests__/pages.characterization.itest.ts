// This test freezes server/api/projects/[cuid]/pages.get.ts's current response
// contract exactly as it behaves today, bugs included. A later move of this
// endpoint's queries onto the service layer must reproduce these snapshots
// byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeDailyPage,
  makeDailyPageCountry,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// Explicit query window, independent of the endpoint's own "3 months back
// from today" default. FIXED_NOW (2026-07-15T12:00:00Z) pins
// calculateTrendWindows()'s bare `new Date()` call, which derives
// recentSince=2026-07-08 / previousSince=2026-07-01 in UTC — both fall inside
// this window, so the recent/previous position split is exercised.
const START_DATE = "2026-07-01";
const END_DATE = "2026-07-10";

const sortByUrl = (rows: Array<Record<string, unknown>>) =>
  [...rows].sort((a, b) => String(a.url).localeCompare(String(b.url)));

describeIntegration("GET /api/projects/:cuid/pages characterization", () => {
  let handler: typeof import("#server/api/projects/[cuid]/pages.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/pages.get")).default;
  });

  it("matches the committed response contract", async () => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

    try {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pages-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-pages",
          rootUrl: "https://pages.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
          propertyUrl: "sc-domain:pages.example.com",
        });

        await makePage({
          projectId: project.id,
          cuid: "test-page-alpha",
          url: "https://pages.example.com/alpha",
          title: "Alpha Page",
          statusCode: 200,
          firstSeenDate: "2026-01-01",
        });
        await makePage({
          projectId: project.id,
          cuid: "test-page-beta",
          url: "https://pages.example.com/beta",
          title: "Beta Page",
          statusCode: 301,
          firstSeenDate: "2026-01-01",
        });
        await makePage({
          projectId: project.id,
          cuid: "test-page-gamma",
          url: "https://pages.example.com/gamma",
          title: "Gamma Page",
          statusCode: 404,
          firstSeenDate: "2026-01-01",
        });

        // alpha: rows on both sides of the recentSince=2026-07-08 boundary,
        // inside the query window — exercises the `change` (position delta)
        // calculation.
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-02",
          pageUrl: "https://pages.example.com/alpha",
          clicks: 10,
          impressions: 200,
          ctr: 0.05,
          position: 8,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-09",
          pageUrl: "https://pages.example.com/alpha",
          clicks: 20,
          impressions: 250,
          ctr: 0.08,
          position: 4,
        });
        // beta: one row, inside window, before the boundary only.
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-03",
          pageUrl: "https://pages.example.com/beta",
          clicks: 5,
          impressions: 100,
          ctr: 0.05,
          position: 12,
        });
        // gamma: one row, inside window, after the boundary only.
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-09",
          pageUrl: "https://pages.example.com/gamma",
          clicks: 3,
          impressions: 90,
          ctr: 0.0333,
          position: 20,
        });
        // Boundary cases: one row before startDate, one row after endDate —
        // neither should affect any total below.
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-06-30",
          pageUrl: "https://pages.example.com/alpha",
          clicks: 999,
          impressions: 9999,
          ctr: 0.5,
          position: 1,
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-11",
          pageUrl: "https://pages.example.com/alpha",
          clicks: 999,
          impressions: 9999,
          ctr: 0.5,
          position: 1,
        });
        // A gsc_daily_page row whose URL matches no page identity.
        // RE-RECORDED (spec 6.3 finding 2): aggregateProjectPages() still
        // drops it from `pages` — there is no page to attribute it to, and
        // inventing one would put traffic on a URL this project may not own —
        // but the drop is no longer silent. `summary.unattributed` now reports
        // it (1 row, 42 clicks, 420 impressions), so the table no longer
        // implies that what it shows is everything. Per-page numbers are
        // unchanged.
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-05",
          pageUrl: "https://pages.example.com/orphan-no-identity",
          clicks: 42,
          impressions: 420,
          ctr: 0.1,
          position: 2,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<Record<string, unknown>>(handler, {
          params: { cuid: project.cuid },
          query: { startDate: START_DATE, endDate: END_DATE },
        });

        const normalized = {
          ...result,
          pages: sortByUrl(result.pages as Array<Record<string, unknown>>),
        };

        expect(normalized).toMatchSnapshot();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("matches the committed response contract for a non-default country filter", async () => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

    try {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pages-owner-country" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-pages-country",
          rootUrl: "https://pages-country.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
          propertyUrl: "sc-domain:pages-country.example.com",
        });

        await makePage({
          projectId: project.id,
          cuid: "test-page-country-alpha",
          url: "https://pages-country.example.com/alpha",
          title: "Alpha Page",
          statusCode: 200,
          firstSeenDate: "2026-01-01",
        });

        // country="deu" row inside the window — must be picked up.
        await makeDailyPageCountry({
          propertyId: property.id,
          date: "2026-07-02",
          pageUrl: "https://pages-country.example.com/alpha",
          country: "deu",
          clicks: 6,
          impressions: 120,
          ctr: 0.05,
          position: 9,
        });
        await makeDailyPageCountry({
          propertyId: property.id,
          date: "2026-07-09",
          pageUrl: "https://pages-country.example.com/alpha",
          country: "deu",
          clicks: 8,
          impressions: 130,
          ctr: 0.0615,
          position: 5,
        });
        // Same window, different country — must NOT be picked up when
        // filtering by "deu".
        await makeDailyPageCountry({
          propertyId: property.id,
          date: "2026-07-02",
          pageUrl: "https://pages-country.example.com/alpha",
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

  it("mode=all: returns only existing pages, excluding pending/redirected/virtual ones", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "pages-all-mode-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-pages-all-mode",
        rootUrl: "https://pages-all-mode.example.com",
      });

      await makePage({
        projectId: project.id,
        url: "https://pages-all-mode.example.com/live",
        statusCode: 200,
      });
      await makePage({
        projectId: project.id,
        url: "https://pages-all-mode.example.com/redirected",
        statusCode: 301,
      });
      await makePage({
        projectId: project.id,
        url: "https://pages-all-mode.example.com/never-crawled",
      });

      await mockSession(owner.id);
      const result = await callEndpoint<{
        pages: Array<{ url: string }>;
      }>(handler, {
        params: { cuid: project.cuid },
        query: { mode: "all" },
      });

      expect(result.pages.map((p) => p.url)).toEqual([
        "https://pages-all-mode.example.com/live",
      ]);
    });
  });

  it("marks only pages first seen inside the period as new", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "pages-owner-new" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-pages-new",
        rootUrl: "https://pages-new.example.com",
      });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: owner.id,
      });
      const oldUrl = "https://pages-new.example.com/old";
      const newUrl = "https://pages-new.example.com/new";

      for (const url of [oldUrl, newUrl]) {
        await makePage({ projectId: project.id, url, statusCode: 200 });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-09",
          pageUrl: url,
          clicks: 1,
          impressions: 10,
        });
      }
      // The same page under its trailing-slash URL counts as seen before.
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-06-30",
        pageUrl: `${oldUrl}/`,
        impressions: 1,
      });

      await mockSession(owner.id);
      const flags = async (startDate: string) => {
        const result = await callEndpoint<{
          pages: Array<{ url: string; isNew: boolean }>;
        }>(handler, {
          params: { cuid: project.cuid },
          query: { startDate, endDate: END_DATE },
        });
        return Object.fromEntries(result.pages.map((p) => [p.url, p.isNew]));
      };

      expect(await flags(START_DATE)).toEqual({
        [oldUrl]: false,
        [newUrl]: true,
      });
      // No data from before the period: nothing can be called new.
      expect(await flags("2026-06-30")).toEqual({
        [oldUrl]: false,
        [newUrl]: false,
      });
    });
  });

  it("returns 404 for a project owned by a different user", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "pages-owner-2" });
      const other = await makeUser({ id: "pages-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-pages-guarded",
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
