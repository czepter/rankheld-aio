// The blocks below the strips (biggest changes, clicks by position, chances,
// brand split) per source: `source=google` is the Google answer, `bing` reads
// the whole Bing weeks of each window, `all` adds both per normalized key.
// TEST_DATABASE_URL only.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeBingConnection,
  makeBingQueryWeekly,
  makeBingSite,
  makeBingTrafficDaily,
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
vi.mock("#server/services/gsc/brand-rollup-enqueue", () => ({
  enqueueBrandRollup: vi.fn(async () => undefined),
}));

type Handler = (event: never) => unknown;

/* Whole Bing weeks of the period: the anchors 2026-11-02 and 2026-11-09. The
   previous period is 2026-10-02 to 2026-10-31. */
const PERIOD = {
  startDate: "2026-11-01",
  endDate: "2026-11-30",
  compare: "previous",
};

type Row = {
  key: string;
  clicksNow: number;
  clicksBefore: number;
  state: string;
};
type Changes = { gained: Row[]; lost: Row[] };
type Insights = {
  positionBuckets: { bucket: string; queries: number; clicks: number }[];
  totalQueries: number;
  opportunities: { query: string; ctr: number; bucketCtr: number }[];
};

describeIntegration("search-performance blocks per source", () => {
  let changes: Handler;
  let insights: Handler;
  let split: Handler;

  beforeAll(async () => {
    const base = "#server/api/projects/[cuid]";
    changes = (await import(`${base}/search-console/changes.get`))
      .default as Handler;
    insights = (await import(`${base}/query-insights.get`)).default as Handler;
    split = (await import(`${base}/search-console/brand-split.get`))
      .default as Handler;
  });

  const call = <T = unknown>(
    handler: Handler,
    cuid: string,
    query: Record<string, string>,
  ) =>
    callEndpoint<T>(handler as never, {
      params: { cuid },
      query: { ...PERIOD, ...query },
    });

  async function seed() {
    const owner = await makeUser();
    const project = await makeProject({
      userId: owner.id,
      rootUrl: "https://example.com",
    });
    const property = await makeGscProperty({
      projectId: project.id,
      userId: owner.id,
      propertyUrl: "sc-domain:example.com",
    });
    const connection = await makeBingConnection({ userId: owner.id });
    const site = await makeBingSite({
      projectId: project.id,
      bingConnectionId: connection.id,
    });

    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-11-10",
      query: "alpha",
      clicks: 10,
      impressions: 100,
      position: 2,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-10-10",
      query: "alpha",
      clicks: 2,
      impressions: 50,
      position: 3,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-10-10",
      query: "gone",
      clicks: 6,
      impressions: 60,
      position: 8,
    });
    await makeBingQueryWeekly({
      siteId: site.id,
      periodDate: "2026-11-09",
      query: "Alpha",
      clicks: 5,
      impressions: 100,
      avgClickPosition: 3,
      avgImpressionPosition: 6,
    });
    await makeBingQueryWeekly({
      siteId: site.id,
      periodDate: "2026-11-09",
      query: "only bing",
      clicks: 3,
      impressions: 30,
      avgClickPosition: 1,
      avgImpressionPosition: 4,
    });
    await makeBingQueryWeekly({
      siteId: site.id,
      periodDate: "2026-10-12",
      query: "alpha",
      clicks: 1,
      impressions: 20,
      avgClickPosition: 5,
      avgImpressionPosition: 7,
    });
    await makeBingTrafficDaily({
      siteId: site.id,
      date: "2026-11-10",
      clicks: 8,
      impressions: 130,
    });
    return { owner, project };
  }

  it("answers 401 without a session and 404 for a foreign project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const stranger = await makeUser();
      for (const handler of [changes, insights, split]) {
        await mockSession(null);
        await expect(
          call(handler, "any", { dimension: "query", source: "all" }),
        ).rejects.toMatchObject({ statusCode: 401 });
        await mockSession(stranger.id);
        await expect(
          call(handler, project.cuid, { dimension: "query", source: "all" }),
        ).rejects.toMatchObject({ statusCode: 404 });
      }
    });
  });

  it("answers source=google exactly as a request without a source", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      for (const handler of [changes, insights, split]) {
        const query = { dimension: "query" };
        expect(
          await call(handler, project.cuid, { ...query, source: "google" }),
        ).toEqual(await call(handler, project.cuid, query));
      }
    });
  });

  it("ranks the changes of Bing's whole weeks for source=bing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const result = await call<Changes>(changes, project.cuid, {
        dimension: "query",
        source: "bing",
      });
      expect(result.gained.map((row) => [row.key, row.clicksNow])).toEqual([
        ["alpha", 5],
        ["only bing", 3],
      ]);
      expect(result.gained[0]).toMatchObject({ clicksBefore: 1 });
      expect(result.gained[1]).toMatchObject({ state: "new" });
      expect(result.lost).toEqual([]);
    });
  });

  it("adds both sources per query for source=all", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const result = await call<Changes>(changes, project.cuid, {
        dimension: "query",
        source: "all",
      });
      const alpha = result.gained.find((row) => row.key === "alpha");
      expect(alpha).toMatchObject({ clicksNow: 15, clicksBefore: 3 });
      expect(result.gained.filter((row) => row.key === "alpha")).toHaveLength(
        1,
      );
      expect(result.gained.map((row) => row.key)).toEqual([
        "alpha",
        "only bing",
      ]);
      expect(result.lost.map((row) => [row.key, row.state])).toEqual([
        ["gone", "dropped"],
      ]);
    });
  });

  it("buckets and rates the chances over the sources", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const bucket = (result: Insights, name: string) =>
        result.positionBuckets.find((entry) => entry.bucket === name)!;

      const google = await call<Insights>(insights, project.cuid, {
        source: "google",
      });
      expect(bucket(google, "top3").queries).toBe(1);

      const bing = await call<Insights>(insights, project.cuid, {
        source: "bing",
      });
      expect(bing.totalQueries).toBe(2);
      expect(bucket(bing, "top4to10").queries).toBe(2);

      const all = await call<Insights>(insights, project.cuid, {
        source: "all",
      });
      /* alpha: 15 clicks, 200 impressions, position 4; only bing: position 4. */
      expect(all.totalQueries).toBe(2);
      expect(bucket(all, "top3").queries).toBe(0);
      expect(bucket(all, "top4to10")).toMatchObject({ queries: 2, clicks: 18 });
      expect(all.opportunities.map((row) => row.query)).toEqual(["alpha"]);
      expect(all.opportunities[0]!.bucketCtr).toBeCloseTo(0.0875, 4);
    });
  });

  it("splits brand weekly and says when there are no brand terms", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      for (const source of ["bing", "all"]) {
        const result = await call<{
          status: string;
          granularity?: string;
          unsplit: { date: string; clicks: number }[];
        }>(split, project.cuid, { source });
        expect(result.status).toBe("no_terms");
        expect(result.granularity).toBe("week");
        /* Bing alone answers its own weeks, only 2026-11-09 holds rows; Beide
           tiles the period into seven day buckets from its start. */
        expect(result.unsplit.map((row) => row.date)).toEqual(
          source === "bing"
            ? ["2026-11-09"]
            : [
                "2026-11-01",
                "2026-11-08",
                "2026-11-15",
                "2026-11-22",
                "2026-11-29",
              ],
        );
      }
    });
  });

  it("leaves Bing out under a country filter", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const bing = await call<Changes>(changes, project.cuid, {
        dimension: "query",
        source: "bing",
        country: "deu",
      });
      expect(bing).toMatchObject({ gained: [], lost: [] });
      const google = await call(changes, project.cuid, {
        dimension: "query",
        country: "deu",
      });
      expect(
        await call(changes, project.cuid, {
          dimension: "query",
          source: "all",
          country: "deu",
        }),
      ).toEqual(google);
    });
  });
});
