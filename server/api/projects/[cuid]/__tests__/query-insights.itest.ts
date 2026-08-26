// Exercises the raw SQL behind the Search Console diagnosis cards against a
// real Postgres: the CTEs, the `= ANY(...)` property binding, the
// impression-weighted position and the per-bucket CTR benchmark.
//
// The point of the endpoint is that it aggregates the FULL window in SQL
// instead of bucketing the capped 500-row queries list, so the fixtures below
// deliberately include a long-tail query that a clicks-ordered top-N would
// have dropped.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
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

const START_DATE = "2026-07-01";
const END_DATE = "2026-07-10";

type InsightsResponse = {
  positionBuckets: {
    bucket: string;
    queries: number;
    clicks: number;
    impressions: number;
  }[];
  totalQueries: number;
  opportunities: {
    query: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    bucketCtr: number;
  }[];
  scannedFrom: string;
};

describeIntegration("GET /api/projects/:cuid/query-insights", () => {
  let handler: typeof import("#server/api/projects/[cuid]/query-insights.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/query-insights.get"))
      .default;
  });

  const seed = async () => {
    const owner = await makeUser({ id: "insights-owner" });
    const project = await makeProject({
      userId: owner.id,
      cuid: "insights-project",
      rootUrl: "https://insights.example.com",
    });
    const property = await makeGscProperty({
      projectId: project.id,
      userId: owner.id,
      propertyUrl: "sc-domain:insights.example.com",
    });

    // One query per bucket, so the distribution has a known shape.
    const rows: Array<[string, number, number, number]> = [
      // query, position, clicks, impressions
      ["rank two", 2, 100, 1000],
      ["rank seven", 7, 40, 1000],
      ["rank fifteen", 15, 10, 1000],
      ["rank thirty", 30, 5, 1000],
      ["rank eighty", 80, 1, 1000],
      // Same bucket as "rank seven" but converts far worse — and with almost
      // no clicks, so a top-N-by-clicks list would never have surfaced it.
      ["long tail underperformer", 8, 2, 5000],
    ];

    for (const [query, position, clicks, impressions] of rows) {
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-05",
        query,
        clicks,
        impressions,
        ctr: clicks / impressions,
        position,
      });
    }

    await mockSession(owner.id);

    return callEndpoint<InsightsResponse>(handler, {
      params: { cuid: project.cuid },
      query: { startDate: START_DATE, endDate: END_DATE, country: "all" },
    });
  };

  it("buckets every query by its impression-weighted position", async () => {
    await withCleanDb(async () => {
      const response = await seed();
      const byBucket = Object.fromEntries(
        response.positionBuckets.map((b) => [b.bucket, b.queries]),
      );

      expect(byBucket).toEqual({
        top3: 1,
        top4to10: 2,
        top11to20: 1,
        top21to50: 1,
        top51plus: 1,
      });
      expect(response.totalQueries).toBe(6);
    });
  });

  it("always returns all five buckets in rank order, zero-filled", async () => {
    await withCleanDb(async () => {
      const response = await seed();

      expect(response.positionBuckets.map((b) => b.bucket)).toEqual([
        "top3",
        "top4to10",
        "top11to20",
        "top21to50",
        "top51plus",
      ]);
    });
  });

  it("surfaces the long-tail query that under-converts for its bucket", async () => {
    await withCleanDb(async () => {
      const response = await seed();
      const queries = response.opportunities.map((o) => o.query);

      // 0.04 CTR vs 0.0004 in the same 4–10 bucket: the weak one is the
      // opportunity, the strong one must not be listed.
      expect(queries).toContain("long tail underperformer");
      expect(queries).not.toContain("rank seven");
      // Ranks below 10 are out of scope for this card entirely.
      expect(queries).not.toContain("rank fifteen");
      expect(queries).not.toContain("rank eighty");
    });
  });

  it("compares against the mean CTR of the same position bucket", async () => {
    await withCleanDb(async () => {
      const response = await seed();
      const row = response.opportunities.find(
        (o) => o.query === "long tail underperformer",
      );

      expect(row).toBeDefined();
      expect(row!.ctr).toBeCloseTo(2 / 5000, 6);
      // Bucket mean over "rank seven" (0.04) and this row (0.0004).
      expect(row!.bucketCtr).toBeCloseTo((0.04 + 0.0004) / 2, 6);
      expect(row!.ctr).toBeLessThan(row!.bucketCtr);
    });
  });

  it("bounds the scanned window to 90 days regardless of the range asked for", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "insights-bounded" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "insights-bounded",
        rootUrl: "https://bounded.example.com",
      });
      await makeGscProperty({
        projectId: project.id,
        userId: owner.id,
        propertyUrl: "sc-domain:bounded.example.com",
      });

      await mockSession(owner.id);

      const response = await callEndpoint<InsightsResponse>(handler, {
        params: { cuid: project.cuid },
        query: {
          startDate: "2020-01-01",
          endDate: "2026-07-10",
          country: "all",
        },
      });

      expect(response.scannedFrom).toBe("2026-04-11");
    });
  });
});
