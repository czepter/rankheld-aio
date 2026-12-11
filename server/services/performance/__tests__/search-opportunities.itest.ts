import { afterAll, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  gaConnections,
  gaDailyLandingPage,
  gscDailyQueryPage,
  projectGaProperties,
  projects,
  searchOpportunities,
} from "#server/db/schema.postgres";
import { ServiceError } from "#server/services/errors";
import {
  computeProjectSearchOpportunities,
  getProjectSearchOpportunities,
} from "#server/services/performance/search-opportunities";
import {
  FIXED_NOW,
  makeDaily,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { pageOpportunitiesQuerySchema } from "#server/utils/search-opportunities-input";

/** Newest day with Search Console data: the window is 2026-06-15 .. 2026-07-12. */
const LATEST = "2026-07-12";
const WINDOW = { startDate: "2026-06-15", endDate: "2026-07-12" };
const HOST = "https://example.com";

type PairInput = {
  page: string;
  query: string;
  impressions: number;
  position: number;
  clicks?: number;
  date?: string;
  pageId?: number | null;
};

describeIntegration("search opportunities (RANKH-66)", () => {
  let userId: string;
  let projectId: number;
  let projectCuid: string;
  let gscPropertyId: number;
  let gaPropertyRowId: number;

  async function addPairs(pairs: PairInput[]) {
    for (let i = 0; i < pairs.length; i += 2000) {
      await db.insert(gscDailyQueryPage).values(
        pairs.slice(i, i + 2000).map((pair) => ({
          projectGscPropertyId: gscPropertyId,
          date: pair.date ?? "2026-07-01",
          query: pair.query,
          pageUrl: `${HOST}${pair.page}`,
          pageId: pair.pageId ?? null,
          clicks: pair.clicks ?? 0,
          impressions: pair.impressions,
          ctr: 0,
          position: pair.position,
          fetchedAt: FIXED_NOW,
        })),
      );
    }
  }

  async function addLanding(
    rows: Array<{
      host?: string;
      path: string;
      sessions: number;
      engaged?: number;
      keyEvents?: number;
      date?: string;
    }>,
  ) {
    await db.insert(gaDailyLandingPage).values(
      rows.map((row) => ({
        projectGaPropertyId: gaPropertyRowId,
        date: row.date ?? "2026-07-01",
        host: row.host ?? "www.example.com",
        landingPath: row.path,
        pageId: null,
        sessions: row.sessions,
        activeUsers: row.sessions,
        engagedSessions: row.engaged ?? 0,
        keyEvents: row.keyEvents ?? 0,
        revenue: 0,
        fetchedAt: FIXED_NOW,
      })),
    );
  }

  async function stored() {
    return db
      .select()
      .from(searchOpportunities)
      .where(eq(searchOpportunities.projectId, projectId));
  }

  /** Runs `work` and returns the SQL statements the postgres driver saw. */
  async function captureStatements(work: () => Promise<unknown>) {
    const options = (
      db.$client as unknown as {
        options: { debug?: (...args: unknown[]) => void };
      }
    ).options;
    const previous = options.debug;
    const statements: string[] = [];
    options.debug = (_id, query) => {
      statements.push(String(query));
    };
    try {
      await work();
    } finally {
      options.debug = previous;
    }
    return statements;
  }

  beforeEach(async () => {
    await truncateAll();
    const user = await makeUser();
    userId = user.id;
    const project = await makeProject({ userId });
    projectId = project.id;
    projectCuid = project.cuid;

    const gsc = await makeGscProperty({ projectId, userId });
    gscPropertyId = gsc.id;
    await makeDaily({ propertyId: gscPropertyId, date: LATEST, clicks: 1 });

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
    const [property] = await db
      .insert(projectGaProperties)
      .values({
        projectId,
        gaConnectionId: connection!.id,
        propertyId: "123456",
        propertyName: "Example GA4",
        backfillStatus: "completed",
        lastSyncAt: FIXED_NOW,
        lastSyncStatus: "completed",
      })
      .returning({ id: projectGaProperties.id });
    gaPropertyRowId = property!.id;
  });

  afterAll(async () => {
    await truncateAll();
  });

  it("treats position 4.0 and 20.0 as candidates, 3.9, 20.1 and 9 impressions as not", async () => {
    await addPairs([
      { page: "/at-four", query: "q", impressions: 20, position: 4 },
      { page: "/at-twenty", query: "q", impressions: 20, position: 20 },
      { page: "/above-band", query: "q", impressions: 20, position: 3.9 },
      { page: "/below-band", query: "q", impressions: 20, position: 20.1 },
      { page: "/too-few", query: "q", impressions: 9, position: 10 },
      { page: "/exactly-ten", query: "q", impressions: 10, position: 10 },
    ]);

    const summary = await computeProjectSearchOpportunities(
      projectId,
      FIXED_NOW,
    );
    expect(summary).toMatchObject({
      status: "ranked",
      pages: 3,
      window: WINDOW,
    });
    expect((await stored()).map((row) => row.pageUrl).sort()).toEqual([
      `${HOST}/at-four`,
      `${HOST}/at-twenty`,
      `${HOST}/exactly-ten`,
    ]);
  });

  it("checks the band on the aggregate of the window, not on single days", async () => {
    // Day one at position 2 and day two at position 8, equal weights: the
    // aggregate is 5, a candidate, although one day lies outside the band.
    await addPairs([
      {
        page: "/mixed",
        query: "q",
        impressions: 50,
        position: 2,
        date: "2026-07-01",
      },
      {
        page: "/mixed",
        query: "q",
        impressions: 50,
        position: 8,
        date: "2026-07-02",
      },
    ]);

    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    const [row] = await stored();
    expect(row).toMatchObject({
      pageUrl: `${HOST}/mixed`,
      demandImpressions: 100,
      candidateQueries: 1,
    });
    expect(row!.avgPosition).toBeCloseTo(5, 4);
  });

  it("sums the candidate pairs of a page and keeps its five best queries", async () => {
    await addPairs(
      Array.from({ length: 7 }, (_, index) => ({
        page: "/many",
        query: `query ${index}`,
        impressions: 100 - index * 10,
        clicks: index,
        position: 10,
      })),
    );

    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    const [row] = await stored();
    expect(row!.demandImpressions).toBe(100 + 90 + 80 + 70 + 60 + 50 + 40);
    expect(row!.candidateQueries).toBe(7);
    expect(row!.topQueries.map((query) => query.query)).toEqual([
      "query 0",
      "query 1",
      "query 2",
      "query 3",
      "query 4",
    ]);
    expect(row!.topQueries[0]).toMatchObject({
      impressions: 100,
      position: 10,
    });
  });

  it("ranks by key events and flags a page without analytics match", async () => {
    await addPairs([
      { page: "/a", query: "a", impressions: 1000, position: 12 },
      { page: "/b", query: "b", impressions: 500, position: 4 },
      { page: "/c", query: "c", impressions: 500, position: 20 },
    ]);
    await addLanding([
      { path: "/a", sessions: 100, keyEvents: 0 },
      // Another spelling of the host and path of /b: still the same page.
      { host: "EXAMPLE.com", path: "/B/", sessions: 100, keyEvents: 10 },
    ]);

    const summary = await computeProjectSearchOpportunities(
      projectId,
      FIXED_NOW,
    );
    expect(summary.valueBasis).toBe("key_events");

    const response = await getProjectSearchOpportunities(userId, projectCuid, {
      limit: 50,
      offset: 0,
      valueMissingOnly: false,
    });
    expect(response.rows.map((row) => [row.pageUrl, row.score])).toEqual([
      [`${HOST}/a`, 59],
      [`${HOST}/b`, 56],
      [`${HOST}/c`, 20],
    ]);
    expect(response).toMatchObject({
      total: 3,
      valueBasis: "key_events",
      valueMissingCount: 1,
      window: WINDOW,
      analytics: { status: "ok" },
    });
    const c = response.rows[2]!;
    expect(c.valueMissing).toBe(true);
    expect(c.value).toMatchObject({ raw: null, percentile: null, weight: 0.3 });
    expect(response.rows[0]!.demand).toMatchObject({
      raw: 1000,
      percentile: 0.8333,
      weight: 0.5,
    });
    expect(response.rows[0]!.reachability).toMatchObject({
      avgPosition: 12,
      percentile: 0.5,
      weight: 0.2,
    });

    const onlyMissing = await getProjectSearchOpportunities(
      userId,
      projectCuid,
      {
        limit: 50,
        offset: 0,
        valueMissingOnly: true,
      },
    );
    expect(onlyMissing.rows.map((row) => row.pageUrl)).toEqual([`${HOST}/c`]);
    expect(onlyMissing).toMatchObject({ total: 1, valueMissingCount: 1 });
  });

  it("falls back to the engagement rate for the whole project, and one key event switches back", async () => {
    await addPairs([
      { page: "/a", query: "a", impressions: 100, position: 10 },
      { page: "/b", query: "b", impressions: 100, position: 10 },
      { page: "/few", query: "c", impressions: 100, position: 10 },
    ]);
    await addLanding([
      { path: "/a", sessions: 100, engaged: 80, keyEvents: 0 },
      { path: "/b", sessions: 100, engaged: 20, keyEvents: 0 },
      { path: "/few", sessions: 9, engaged: 9, keyEvents: 0 },
    ]);

    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    let rows = await stored();
    expect(new Set(rows.map((row) => row.valueBasis))).toEqual(
      new Set(["engagement_rate"]),
    );
    const byUrl = new Map(rows.map((row) => [row.pageUrl, row]));
    expect(byUrl.get(`${HOST}/a`)!.valueRaw).toBeCloseTo(0.8, 4);
    expect(byUrl.get(`${HOST}/b`)!.valueRaw).toBeCloseTo(0.2, 4);
    expect(byUrl.get(`${HOST}/few`)!.valueRaw).toBeNull();

    // One key event anywhere in the window switches every row back.
    await addLanding([
      { path: "/b", sessions: 1, keyEvents: 1, date: "2026-07-02" },
    ]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    rows = await stored();
    expect(new Set(rows.map((row) => row.valueBasis))).toEqual(
      new Set(["key_events"]),
    );
    expect(rows.find((row) => row.pageUrl === `${HOST}/a`)!.valueRaw).toBe(0);
    expect(rows.find((row) => row.pageUrl === `${HOST}/b`)!.valueRaw).toBe(1);
  });

  it("only counts landing rows inside the window", async () => {
    await addPairs([
      { page: "/a", query: "a", impressions: 100, position: 10 },
    ]);
    await addLanding([
      { path: "/a", sessions: 100, keyEvents: 50, date: "2026-06-14" },
      { path: "/a", sessions: 100, keyEvents: 3, date: "2026-06-15" },
    ]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    expect((await stored())[0]!.valueRaw).toBe(3);
  });

  it("replaces the previous run and links the page row when the URL has one", async () => {
    const page = await makePage({
      projectId,
      url: `${HOST}/a`,
      title: "Page A",
    });
    await addPairs([
      {
        page: "/a",
        query: "a",
        impressions: 100,
        position: 10,
        pageId: page.id,
      },
      { page: "/old", query: "o", impressions: 100, position: 10 },
    ]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    expect(await stored()).toHaveLength(2);

    await db.delete(gscDailyQueryPage);
    await addPairs([
      {
        page: "/a",
        query: "a",
        impressions: 100,
        position: 10,
        pageId: page.id,
      },
    ]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);

    const response = await getProjectSearchOpportunities(userId, projectCuid, {
      limit: 50,
      offset: 0,
      valueMissingOnly: false,
    });
    expect(response.rows).toHaveLength(1);
    expect(response.rows[0]).toMatchObject({
      pageUrl: `${HOST}/a`,
      pageCuid: page.cuid,
      pageTitle: "Page A",
    });
  });

  it("gives a project without analytics no rows and removes those of an earlier run", async () => {
    await addPairs([
      { page: "/a", query: "a", impressions: 100, position: 10 },
    ]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    expect(await stored()).toHaveLength(1);

    await db
      .update(projectGaProperties)
      .set({ disconnectedAt: new Date(), gaConnectionId: null })
      .where(eq(projectGaProperties.id, gaPropertyRowId));

    expect(
      await computeProjectSearchOpportunities(projectId, FIXED_NOW),
    ).toMatchObject({ status: "no_analytics", pages: 0 });
    expect(await stored()).toHaveLength(0);

    const response = await getProjectSearchOpportunities(userId, projectCuid, {
      limit: 50,
      offset: 0,
      valueMissingOnly: false,
    });
    expect(response).toMatchObject({
      rows: [],
      total: 0,
      valueBasis: null,
      window: null,
      computedAt: null,
      analytics: { status: "missing" },
    });
  });

  it("reports the reconnect state but keeps the rows while the connection needs a new grant", async () => {
    await addPairs([
      { page: "/a", query: "a", impressions: 100, position: 10 },
    ]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    await db.update(gaConnections).set({ reauthRequiredAt: new Date() });

    const response = await getProjectSearchOpportunities(userId, projectCuid, {
      limit: 50,
      offset: 0,
      valueMissingOnly: false,
    });
    expect(response.analytics.status).toBe("reauth");
    expect(response.rows).toHaveLength(1);
  });

  it("answers 404 for a project of another user", async () => {
    const other = await makeUser();
    await expect(
      getProjectSearchOpportunities(other.id, projectCuid, {
        limit: 50,
        offset: 0,
        valueMissingOnly: false,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      getProjectSearchOpportunities(userId, "does-not-exist", {
        limit: 50,
        offset: 0,
        valueMissingOnly: false,
      }),
    ).rejects.toBeInstanceOf(ServiceError);
  });

  it("pages through the list and orders ties by demand, then URL", async () => {
    await addPairs(
      Array.from({ length: 5 }, (_, index) => ({
        page: `/p${index}`,
        query: `q${index}`,
        impressions: 100,
        position: 10,
      })),
    );
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);

    const first = await getProjectSearchOpportunities(userId, projectCuid, {
      limit: 2,
      offset: 0,
      valueMissingOnly: false,
    });
    const second = await getProjectSearchOpportunities(userId, projectCuid, {
      limit: 2,
      offset: 2,
      valueMissingOnly: false,
    });
    expect(first.total).toBe(5);
    expect([...first.rows, ...second.rows].map((row) => row.pageUrl)).toEqual([
      `${HOST}/p0`,
      `${HOST}/p1`,
      `${HOST}/p2`,
      `${HOST}/p3`,
    ]);
  });

  it("reads only search_opportunities, never the Search Console or analytics archives", async () => {
    await addPairs([
      { page: "/a", query: "a", impressions: 100, position: 10 },
    ]);
    await addLanding([{ path: "/a", sessions: 10, keyEvents: 1 }]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);

    const statements = await captureStatements(() =>
      getProjectSearchOpportunities(userId, projectCuid, {
        limit: 50,
        offset: 0,
        valueMissingOnly: false,
      }),
    );

    expect(statements.length).toBeGreaterThan(0);
    const text = statements.join("\n");
    expect(text).toContain("search_opportunities");
    expect(text).not.toMatch(/gsc_daily/);
    expect(text).not.toMatch(/ga_daily/);
  });

  it("issues the same number of statements for 10 and for 1,000 candidate pages", async () => {
    const seed = (count: number) =>
      addPairs(
        Array.from({ length: count }, (_, index) => ({
          page: `/page-${index}`,
          query: `query ${index}`,
          impressions: 20 + (index % 50),
          position: 4 + (index % 16),
        })),
      );
    const landing = (count: number) =>
      addLanding(
        Array.from({ length: count }, (_, index) => ({
          path: `/page-${index}`,
          sessions: 20 + index,
          keyEvents: index % 7,
        })),
      );

    await seed(10);
    await landing(10);
    const small = await captureStatements(() =>
      computeProjectSearchOpportunities(projectId, FIXED_NOW),
    );
    expect(await stored()).toHaveLength(10);

    await db.delete(gscDailyQueryPage);
    await db.delete(gaDailyLandingPage);
    await seed(1000);
    await landing(1000);
    const large = await captureStatements(() =>
      computeProjectSearchOpportunities(projectId, FIXED_NOW),
    );
    expect(await stored()).toHaveLength(1000);

    expect(small.length).toBeGreaterThan(0);
    expect(large.length).toBe(small.length);
  });

  it("clears the rows and says why when the window has no candidates", async () => {
    await addPairs([
      { page: "/a", query: "a", impressions: 100, position: 10 },
    ]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    await db.delete(gscDailyQueryPage);

    expect(
      await computeProjectSearchOpportunities(projectId, FIXED_NOW),
    ).toMatchObject({ status: "no_candidates", pages: 0, window: WINDOW });
    expect(await stored()).toHaveLength(0);
  });

  it("removes the rows with the project", async () => {
    await addPairs([
      { page: "/a", query: "a", impressions: 100, position: 10 },
    ]);
    await computeProjectSearchOpportunities(projectId, FIXED_NOW);
    await db.delete(projects);
    expect(await stored()).toHaveLength(0);
  });

  it("rejects a limit above 100 and defaults to 50", () => {
    expect(
      pageOpportunitiesQuerySchema.safeParse({ limit: "101" }).success,
    ).toBe(false);
    expect(pageOpportunitiesQuerySchema.safeParse({ limit: "0" }).success).toBe(
      false,
    );
    expect(pageOpportunitiesQuerySchema.parse({})).toEqual({
      limit: 50,
      offset: 0,
      valueMissing: false,
    });
    expect(pageOpportunitiesQuerySchema.parse({ limit: "100" }).limit).toBe(
      100,
    );
  });
});
