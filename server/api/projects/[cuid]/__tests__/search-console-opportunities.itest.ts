// Exercises the striking-distance endpoint against a real Postgres: the
// impression-weighted position over the whole window, the band and impression
// floor applied AFTER the aggregation, the 100-row limit with its total, the
// country table switch, the best page, the previous/year trend and the window
// anchored on the newest data day.
//
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  analyticsDailyLandingPage,
  gaConnections,
  projectAnalyticsSources,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeDaily,
  makeDailyQuery,
  makeDailyQueryCountry,
  FIXED_NOW,
  makeDailyQueryPage,
  makeGscProperty,
  makeKeywordQuery,
  makeProject,
  makeUnassignedKeywordDaily,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type {
  StrikingDistanceQueryDetail,
  StrikingDistanceResponse,
} from "~~/shared/types/striking-distance";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const START = "2026-07-01";
const END = "2026-07-28";
const RANGE = { startDate: START, endDate: END, country: "all" };

type Response = StrikingDistanceResponse;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

describeIntegration(
  "GET /api/projects/:cuid/search-console/opportunities",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/search-console/opportunities.get").default;
    let panelHandler: typeof import("#server/api/projects/[cuid]/search-console/opportunities/query.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/search-console/opportunities.get")
      ).default;
      panelHandler = (
        await import("#server/api/projects/[cuid]/search-console/opportunities/query.get")
      ).default;
    });

    const panel = (
      cuid: string,
      text: string,
      query: Record<string, string> = RANGE,
    ): Promise<StrikingDistanceQueryDetail> =>
      callEndpoint<StrikingDistanceQueryDetail>(panelHandler, {
        params: { cuid },
        query: { ...query, query: text },
      });

    /** A query-and-page row on 2026-07-10. */
    const pageRow = (
      propertyId: number,
      query: string,
      path: string,
      impressions: number,
      extra: { clicks?: number; position?: number; date?: string } = {},
    ) =>
      makeDailyQueryPage({
        propertyId,
        date: extra.date ?? "2026-07-10",
        query,
        pageUrl: `https://site.example.com${path}`,
        impressions,
        clicks: extra.clicks ?? 0,
        position: extra.position ?? 9,
      });

    /** A connected analytics property with one landing-page row per path. */
    const seedAnalytics = async (
      projectId: number,
      userId: string,
      keyEventsByPath: Record<string, number>,
    ) => {
      const [connection] = await db
        .insert(gaConnections)
        .values({
          userId,
          googleAccountEmail: "ga@example.com",
          accessTokenEncrypted: "enc-access",
          refreshTokenEncrypted: "enc-refresh",
          scopes: ["https://www.googleapis.com/auth/analytics.readonly"],
          expiresAt: new Date(FIXED_NOW.getTime() + 3_600_000),
        })
        .returning({ id: gaConnections.id });
      const [source] = await db
        .insert(projectAnalyticsSources)
        .values({
          projectId,
          gaConnectionId: connection!.id,
          provider: "google",
          siteId: "123456",
          siteName: "Example GA4",
        })
        .returning({ id: projectAnalyticsSources.id });

      await db.insert(analyticsDailyLandingPage).values(
        Object.entries(keyEventsByPath).map(([landingPath, keyEvents]) => ({
          analyticsSourceId: source!.id,
          date: "2026-07-10",
          host: "site.example.com",
          landingPath,
          sessions: 100,
          activeUsers: 100,
          engagedSessions: 50,
          keyEvents,
          fetchedAt: FIXED_NOW,
        })),
      );
    };

    const seedProject = async (suffix: string, lastSyncAt?: Date) => {
      const owner = await makeUser({ id: `opp-owner-${suffix}` });
      const project = await makeProject({
        userId: owner.id,
        cuid: `opp-project-${suffix}`,
        rootUrl: `https://${suffix}.example.com`,
      });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: owner.id,
        propertyUrl: `sc-domain:${suffix}.example.com`,
        lastSyncAt: lastSyncAt ?? null,
      });

      // The freshness lookup reads the site-level table: the newest day with
      // data is the one that has a gsc_daily row.
      await makeDaily({ propertyId: property.id, date: END, impressions: 1 });

      return { owner, project, property };
    };

    const call = (
      cuid: string,
      query: Record<string, string> = RANGE,
    ): Promise<Response> =>
      callEndpoint<Response>(handler, { params: { cuid }, query });

    const day = (
      propertyId: number,
      query: string,
      position: number,
      impressions: number,
      date = "2026-07-10",
      clicks = 0,
    ) =>
      makeDailyQuery({
        propertyId,
        date,
        query,
        position,
        impressions,
        clicks,
        ctr: impressions > 0 ? clicks / impressions : 0,
      });

    it("weights the position by impressions, in both directions", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("weight");

        // Mean of the days is 19 (inside the band by accident); the weighted
        // value is about 8.02 and must be what is reported.
        await day(property.id, "weighted into band", 8, 1000, "2026-07-10");
        await day(property.id, "weighted into band", 30, 1, "2026-07-11");
        // Mean of the days is 11.5 (inside the band); the weighted value is
        // about 3.02, so the query is OUT.
        await day(property.id, "weighted out of band", 3, 1000, "2026-07-10");
        await day(property.id, "weighted out of band", 20, 1, "2026-07-11");
        await mockSession(owner.id);

        const response = await call(project.cuid);
        const row = response.rows.find((r) => r.query === "weighted into band");

        expect(row).toBeDefined();
        expect(row!.position).toBeCloseTo(8.02, 2);
        expect(response.rows.map((r) => r.query)).not.toContain(
          "weighted out of band",
        );
      });
    });

    it("includes 5.0 and 20.0 and excludes 4.99 and 20.01; 9 impressions are out, 10 are in", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("bounds");

        await day(property.id, "at five", 5, 100);
        await day(property.id, "at twenty", 20, 100);
        await day(property.id, "below five", 4.99, 100);
        await day(property.id, "above twenty", 20.01, 100);
        await day(property.id, "nine impressions", 12, 9);
        await day(property.id, "ten impressions", 12, 10);
        await mockSession(owner.id);

        const queries = (await call(project.cuid)).rows.map((r) => r.query);

        expect(queries).toContain("at five");
        expect(queries).toContain("at twenty");
        expect(queries).toContain("ten impressions");
        expect(queries).not.toContain("below five");
        expect(queries).not.toContain("above twenty");
        expect(queries).not.toContain("nine impressions");
      });
    });

    it("sorts by impressions, breaks ties by query, limits to 100 and reports the total", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("limit");

        for (let index = 1; index <= 105; index += 1) {
          await day(
            property.id,
            `query ${String(index).padStart(3, "0")}`,
            10,
            1000 + index,
          );
        }
        // Two queries with the same impressions as the smallest of the top 100.
        await day(property.id, "tie b", 10, 1006);
        await day(property.id, "tie a", 10, 1006);
        await mockSession(owner.id);

        const response = await call(project.cuid, {
          ...RANGE,
          sort: "impressions",
        });

        expect(response.rows).toHaveLength(100);
        expect(response.totalMatches).toBe(107);
        const impressions = response.rows.map((r) => r.impressions);
        expect(impressions).toEqual([...impressions].sort((a, b) => b - a));
        // 1006 is shared by "query 006", "tie a" and "tie b" and only one
        // place is left: the cut falls on the query text, so it is stable.
        const queries = response.rows.map((r) => r.query);
        expect(queries.at(-1)).toBe("query 006");
        expect(queries).not.toContain("tie a");
        expect(queries).not.toContain("tie b");
      });
    });

    it("derives the CTR from the sums", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("ctr");

        await day(property.id, "ctr query", 9, 1000, "2026-07-10", 100);
        await day(property.id, "ctr query", 9, 1000, "2026-07-11", 0);
        await mockSession(owner.id);

        const row = (await call(project.cuid)).rows.find(
          (r) => r.query === "ctr query",
        );

        expect(row).toMatchObject({ clicks: 100, impressions: 2000, ctr: 5 });
      });
    });

    it("reads the country table, and only it, when a country is chosen", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("country");

        await day(property.id, "all countries only", 9, 500);
        await makeDailyQueryCountry({
          propertyId: property.id,
          date: "2026-07-10",
          query: "germany only",
          country: "deu",
          position: 9,
          impressions: 500,
        });
        await mockSession(owner.id);

        const all = await call(project.cuid);
        const deu = await call(project.cuid, { ...RANGE, country: "deu" });

        expect(all.rows.map((r) => r.query)).toEqual(["all countries only"]);
        expect(deu.rows.map((r) => r.query)).toEqual(["germany only"]);
      });
    });

    it("picks the page with the most impressions as the best page, across countries", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("page");

        await makeDailyQueryCountry({
          propertyId: property.id,
          date: "2026-07-10",
          query: "paged",
          country: "deu",
          position: 9,
          impressions: 500,
        });
        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-10",
          query: "paged",
          pageUrl: "https://page.example.com/low",
          impressions: 100,
        });
        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-10",
          query: "paged",
          pageUrl: "https://page.example.com/high",
          impressions: 400,
        });
        await mockSession(owner.id);

        const row = (await call(project.cuid, { ...RANGE, country: "deu" }))
          .rows[0];

        expect(row?.bestPage).toEqual({
          url: "https://page.example.com/high",
          impressions: 400,
        });
      });
    });

    it("signs the trend as previous minus current for the previous period", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("trend");

        await day(property.id, "improving", 8, 500, "2026-07-10");
        await day(property.id, "improving", 12, 500, "2026-06-10");
        await day(property.id, "worsening", 8, 500, "2026-07-10");
        await day(property.id, "worsening", 6, 500, "2026-06-10");
        await day(property.id, "brand new", 8, 500, "2026-07-10");
        await mockSession(owner.id);

        const response = await call(project.cuid);
        const byQuery = Object.fromEntries(
          response.rows.map((r) => [r.query, r.change]),
        );

        expect(response.comparisonWindow).toEqual({
          startDate: "2026-06-03",
          endDate: "2026-06-30",
        });
        expect(byQuery.improving).toBe(4);
        expect(byQuery.worsening).toBe(-2);
        expect(byQuery["brand new"]).toBeNull();
      });
    });

    it("compares against the same dates a year earlier in year mode", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("year");

        await day(property.id, "yearly", 8, 500, "2026-07-10");
        await day(property.id, "yearly", 10, 500, "2025-07-10");
        await mockSession(owner.id);

        const response = await call(project.cuid, {
          ...RANGE,
          compare: "year",
        });

        expect(response.comparisonWindow).toEqual({
          startDate: "2025-07-01",
          endDate: "2025-07-28",
        });
        expect(response.rows[0]?.change).toBe(2);
      });
    });

    it("anchors the window on the newest data day and keeps its length", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("shift");

        // The newest gsc_daily row is on END; the request ends after it.
        await day(property.id, "shifted", 9, 500, "2026-07-20");
        await mockSession(owner.id);

        const response = await call(project.cuid, {
          ...RANGE,
          endDate: "2026-08-05",
          startDate: "2026-07-09",
        });

        // 28 requested days ending 2026-08-05, shifted to the newest data day.
        expect(response.dataThrough).toBe(END);
        expect(response.window).toEqual({ startDate: START, endDate: END });
        expect(response.comparisonWindow).toEqual({
          startDate: "2026-06-03",
          endDate: "2026-06-30",
        });
      });
    });

    it("evaluates 28 days ending on the newest data day when no dates are given", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "opp-owner-default" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "opp-project-default",
          rootUrl: "https://default.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
          propertyUrl: "sc-domain:default.example.com",
        });
        // Google's lag: the newest day with data is a few days back.
        const newest = isoDay(new Date(Date.now() - 4 * 86_400_000));
        const insideWindow = isoDay(new Date(Date.now() - 30 * 86_400_000));
        const outsideWindow = isoDay(new Date(Date.now() - 80 * 86_400_000));
        await makeDaily({
          propertyId: property.id,
          date: newest,
          impressions: 1,
        });
        await day(property.id, "inside default", 9, 500, insideWindow);
        await day(property.id, "outside default", 9, 500, outsideWindow);
        await mockSession(owner.id);

        const response = await callEndpoint<Response>(handler, {
          params: { cuid: project.cuid },
        });

        expect(response.window?.endDate).toBe(newest);
        const start = new Date(`${response.window!.startDate}T00:00:00Z`);
        const end = new Date(`${response.window!.endDate}T00:00:00Z`);
        expect((end.getTime() - start.getTime()) / 86_400_000 + 1).toBe(28);
        // Not the 3 months of the shared filter.
        expect(response.rows.map((r) => r.query)).toEqual(["inside default"]);
        expect(response.windowClamped).toBe(false);
      });
    });

    it("cuts a longer request to 90 days and says so", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await seedProject("clamp");
        await mockSession(owner.id);

        const response = await call(project.cuid, {
          ...RANGE,
          startDate: "2026-01-01",
        });

        expect(response.windowClamped).toBe(true);
        expect(response.window).toEqual({
          startDate: "2026-04-30",
          endDate: END,
        });
      });
    });

    it("links a query to its keyword id and leaves an unknown query without one", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("ids");

        await day(property.id, "Known Query", 9, 600);
        await day(property.id, "unknown query", 9, 500);
        await makeKeywordQuery({
          projectId: project.id,
          cuid: "kq-known",
          query: "Known Query",
          normalizedQuery: "known query",
        });
        await mockSession(owner.id);

        const byQuery = Object.fromEntries(
          (await call(project.cuid)).rows.map((r) => [r.query, r.id]),
        );

        expect(byQuery["Known Query"]).toBe("kq-known");
        expect(byQuery["unknown query"]).toBeNull();
      });
    });

    it("adds no synthetic 'not assigned' row", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("unassigned");

        await day(property.id, "real query", 9, 500);
        await makeUnassignedKeywordDaily({
          projectId: project.id,
          propertyId: property.id,
          date: "2026-07-10",
          impressions: 5000,
          position: null,
        });
        await mockSession(owner.id);

        const response = await call(project.cuid);

        expect(response.rows.map((r) => r.query)).toEqual(["real query"]);
        expect(response.totalMatches).toBe(1);
      });
    });

    it("reports the freshness: newest data day and the last sync", async () => {
      await withCleanDb(async () => {
        const syncedAt = new Date("2026-07-29T04:00:00.000Z");
        const { owner, project } = await seedProject("fresh", syncedAt);
        await mockSession(owner.id);

        const response = await call(project.cuid);

        expect(response.dataThrough).toBe(END);
        expect(response.lastSyncAt).toBe(syncedAt.toISOString());
      });
    });

    it("answers 404 for a project the user does not own", async () => {
      await withCleanDb(async () => {
        const { project } = await seedProject("owned");
        const stranger = await makeUser({ id: "opp-stranger" });
        await mockSession(stranger.id);

        await expect(call(project.cuid)).rejects.toMatchObject({
          statusCode: 404,
        });
        await expect(call("does-not-exist")).rejects.toMatchObject({
          statusCode: 404,
        });
      });
    });

    it("answers hasProperty false for a project without a property", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "opp-owner-bare" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "opp-project-bare",
          rootUrl: "https://bare.example.com",
        });
        await mockSession(owner.id);

        const response = await call(project.cuid);

        expect(response).toMatchObject({
          hasProperty: false,
          rows: [],
          window: null,
        });
      });
    });

    it("answers 401 without a session", async () => {
      await withCleanDb(async () => {
        const { project } = await seedProject("anon");
        await mockSession(null);

        await expect(call(project.cuid)).rejects.toMatchObject({
          statusCode: 401,
        });
      });
    });

    it("ranks every part against all matches, not only the returned rows", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("allpct");

        for (let index = 1; index <= 120; index += 1) {
          await day(property.id, `query ${index}`, 10, 100 + index);
        }
        // Outside the band: part of no population.
        await day(property.id, "too good", 2, 9000);
        await mockSession(owner.id);

        const first = await call(project.cuid, { ...RANGE, limit: "1" });
        const hundredth = await call(project.cuid, {
          ...RANGE,
          limit: "1",
          offset: "99",
        });

        expect(first.totalMatches).toBe(120);
        expect(first.rows).toHaveLength(1);
        expect(first.rows[0]?.query).toBe("query 120");
        // 119 of 120 matches have less demand.
        expect(first.rows[0]?.demand.percentile).toBeCloseTo(119.5 / 120, 4);
        // The 100th row is still above the 20 rows past the limit.
        expect(hundredth.rows[0]?.demand.percentile).toBeCloseTo(20.5 / 120, 4);
      });
    });

    it("scores without analytics from demand 70 and reachability 30", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("noga");

        await day(property.id, "big and far", 18, 1000);
        await day(property.id, "small and near", 6, 100);
        await pageRow(property.id, "big and far", "/a", 1000);
        await mockSession(owner.id);

        const response = await call(project.cuid);

        expect(response.analytics.status).toBe("missing");
        expect(response.valueBasis).toBeNull();
        expect(response.weights).toEqual({
          demand: 0.7,
          value: 0,
          reach: 0.3,
        });
        expect(response.rows.map((r) => [r.query, r.score])).toEqual([
          ["big and far", 60],
          ["small and near", 40],
        ]);
        expect(response.rows[0]).toMatchObject({
          value: { raw: null, percentile: null, weight: 0, points: 0 },
          valueMissingReason: "analytics_not_connected",
          bestPage: {
            url: "https://site.example.com/a",
            impressions: 1000,
          },
        });
      });
    });

    it("adds the key events of the best page, and counts an unmatched one as 0", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("value");
        await seedAnalytics(project.id, owner.id, {
          "/none": 0,
          "/many": 10,
          "/weaker": 500,
        });

        await day(property.id, "no events", 12, 1000);
        await day(property.id, "many events", 6, 500);
        await day(property.id, "unmatched", 18, 500);
        await day(property.id, "pageless", 18, 500);
        await pageRow(property.id, "no events", "/none", 900);
        await pageRow(property.id, "many events", "/many", 400);
        // Not the best page of the query, whatever it brings.
        await pageRow(property.id, "many events", "/weaker", 100);
        await pageRow(property.id, "unmatched", "/no-analytics", 500);
        await mockSession(owner.id);

        const response = await call(project.cuid);
        const rows = Object.fromEntries(response.rows.map((r) => [r.query, r]));

        expect(response.analytics.status).toBe("ok");
        expect(response.valueBasis).toBe("key_events");
        expect(response.weights).toEqual({
          demand: 0.5,
          value: 0.3,
          reach: 0.2,
        });
        expect(rows["no events"]?.value).toMatchObject({
          raw: 0,
          basis: "key_events",
          percentile: 0.25,
        });
        expect(rows["many events"]?.value).toMatchObject({
          raw: 10,
          percentile: 0.75,
        });
        for (const query of ["unmatched", "pageless"]) {
          expect(rows[query]).toMatchObject({
            value: { raw: null, percentile: null, points: 0 },
            valueMissing: true,
            valueMissingReason: "no_landing_page",
          });
        }
      });
    });

    it("lifts a query past the 100-row cut when its page brings the value", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("lift");
        await seedAnalytics(project.id, owner.id, { "/money": 50, "/idle": 0 });

        for (let index = 1; index <= 110; index += 1) {
          await day(property.id, `filler ${index}`, 10, 100 + index);
          await pageRow(property.id, `filler ${index}`, "/idle", 100 + index);
        }
        await day(property.id, "small but valuable", 6, 20);
        await pageRow(property.id, "small but valuable", "/money", 20);
        await mockSession(owner.id);

        const byScore = await call(project.cuid);
        const byImpressions = await call(project.cuid, {
          ...RANGE,
          sort: "impressions",
        });

        expect(byScore.rows.map((r) => r.query)).toContain(
          "small but valuable",
        );
        expect(byImpressions.rows.map((r) => r.query)).not.toContain(
          "small but valuable",
        );
      });
    });

    it("sorts by trend across all matches, new queries last", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("trendsort");

        await day(property.id, "new one", 8, 900);
        await day(property.id, "loser", 8, 800);
        await day(property.id, "loser", 6, 800, "2026-06-10");
        await day(property.id, "winner", 8, 50);
        await day(property.id, "winner", 15, 50, "2026-06-10");
        await mockSession(owner.id);

        const response = await call(project.cuid, {
          ...RANGE,
          sort: "trend",
        });

        expect(response.rows.map((r) => [r.query, r.change])).toEqual([
          ["winner", 7],
          ["loser", -2],
          ["new one", null],
        ]);
      });
    });

    it("scores within the country's matches and takes the best page across countries", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("ctry");
        await seedAnalytics(project.id, owner.id, { "/a": 3 });

        await day(property.id, "german query", 9, 9000);
        await day(property.id, "elsewhere", 9, 9000);
        await makeDailyQueryCountry({
          propertyId: property.id,
          date: "2026-07-10",
          query: "german query",
          country: "deu",
          position: 7,
          impressions: 50,
        });
        await pageRow(property.id, "german query", "/a", 9000);
        await mockSession(owner.id);

        const response = await call(project.cuid, {
          ...RANGE,
          country: "deu",
        });

        expect(response.totalMatches).toBe(1);
        expect(response.rows[0]).toMatchObject({
          impressions: 50,
          position: 7,
          demand: { percentile: 0.5 },
          value: { raw: 3, percentile: 0.5 },
          score: 50,
          bestPage: {
            url: "https://site.example.com/a",
            impressions: 9000,
          },
        });
      });
    });

    it("shows one query day by day with its ranking pages", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("panel");
        const text = "a/b?c=d&e=%20#f + 'g' müller 🎉";

        await day(property.id, text, 8, 300, "2026-07-10");
        await day(property.id, text, 6.5, 100, "2026-07-12");
        await day(property.id, "another query", 3, 100, "2026-07-10");
        await pageRow(property.id, text, "/low", 40, { position: 11 });
        await pageRow(property.id, text, "/top", 300, {
          clicks: 9,
          position: 8,
        });
        await pageRow(property.id, text, "/top", 100, {
          clicks: 1,
          position: 6,
          date: "2026-07-12",
        });
        await pageRow(property.id, "another query", "/other", 999);
        await mockSession(owner.id);

        const detail = await panel(project.cuid, text);

        expect(detail.query).toBe(text);
        expect(detail.window).toEqual({ startDate: START, endDate: END });
        expect(detail.positions).toHaveLength(28);
        expect(
          detail.positions.filter((entry) => entry.position !== null),
        ).toEqual([
          { date: "2026-07-10", position: 8 },
          { date: "2026-07-12", position: 6.5 },
        ]);
        expect(detail.pages).toEqual([
          {
            url: "https://site.example.com/top",
            impressions: 400,
            clicks: 10,
            position: 7.5,
          },
          {
            url: "https://site.example.com/low",
            impressions: 40,
            clicks: 0,
            position: 11,
          },
        ]);
        // The first page is the best page of the list.
        const list = await call(project.cuid);
        expect(list.rows.find((r) => r.query === text)?.bestPage?.url).toBe(
          detail.pages[0]!.url,
        );
      });
    });

    it("follows the country for the positions and says the pages are for all countries", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("panelctry");

        await day(property.id, "shoes", 12, 900);
        await makeDailyQueryCountry({
          propertyId: property.id,
          date: "2026-07-10",
          query: "shoes",
          country: "deu",
          position: 7,
          impressions: 50,
        });
        await pageRow(property.id, "shoes", "/shoes", 900, { position: 12 });
        await mockSession(owner.id);

        const detail = await panel(project.cuid, "shoes", {
          ...RANGE,
          country: "deu",
        });

        expect(detail.country).toBe("deu");
        expect(detail.pageAttributionCountryScope).toBe("all");
        expect(
          detail.positions.find((entry) => entry.date === "2026-07-10"),
        ).toEqual({ date: "2026-07-10", position: 7 });
        expect(detail.pages).toMatchObject([
          { url: "https://site.example.com/shoes", impressions: 900 },
        ]);
      });
    });

    it("answers empty for a query without data and 404 for another owner's project", async () => {
      await withCleanDb(async () => {
        const { owner, project, property } = await seedProject("panelown");
        await day(property.id, "mine", 9, 500);
        await pageRow(property.id, "mine", "/mine", 500);
        await mockSession(owner.id);

        const unknown = await panel(project.cuid, "never searched");

        expect(unknown.pages).toEqual([]);
        expect(
          unknown.positions.every((entry) => entry.position === null),
        ).toBe(true);

        const stranger = await makeUser({ id: "opp-panel-stranger" });
        await mockSession(stranger.id);

        await expect(panel(project.cuid, "mine")).rejects.toMatchObject({
          statusCode: 404,
        });
        await expect(panel("does-not-exist", "mine")).rejects.toMatchObject({
          statusCode: 404,
        });
      });
    });
  },
);
