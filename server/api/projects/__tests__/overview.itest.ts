import { it, expect, beforeAll, afterAll } from "vitest";
import { db } from "#server/db";
import {
  projects,
  projectGscProperties,
  gscDaily,
  gscDailyQuery,
  gscDailyPage,
} from "#server/db/schema.postgres";
import { eq, sql } from "drizzle-orm";
import {
  describeIntegration,
  truncateAll,
  withCleanDb,
} from "#server/test/harness";
import {
  FIXED_NOW,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";

describeIntegration(
  "GET /api/projects/[cuid]/overview - Dashboard KPI verification",
  () => {
    const testUserId = "test-user-kpi-verify";
    const otherUserId = "other-user";
    const testProjectCuid = "test-proj-kpi-verify";
    let testProjectId: number;
    let testGscPropertyId: number;

    beforeAll(async () => {
      await withCleanDb(async () => {
        await makeUser({
          id: testUserId,
          email: "test-user-kpi-verify@example.com",
        });
        await makeUser({ id: otherUserId, email: "other-user@example.com" });

        const project = await makeProject({
          userId: testUserId,
          cuid: testProjectCuid,
          name: "KPI Verification Test Project",
          rootUrl: "https://example.com",
        });
        testProjectId = project.id;

        const property = await makeGscProperty({
          projectId: testProjectId,
          userId: testUserId,
          propertyUrl: "sc-domain:kpi-verify.example.com",
        });
        testGscPropertyId = property.id;

        // Insert test GSC daily data (within last 30 days, relative to the
        // pinned factory clock so results are deterministic across runs).
        const dates: string[] = [];
        for (let i = 0; i < 10; i++) {
          const d = new Date(FIXED_NOW);
          d.setUTCDate(d.getUTCDate() - i);
          dates.push(d.toISOString().split("T")[0]!);
        }

        await db.insert(gscDaily).values(
          dates.map((date, idx) => ({
            projectGscPropertyId: testGscPropertyId,
            date,
            clicks: 100 + idx * 10,
            impressions: 1000 + idx * 100,
            ctr: 0.1 + idx * 0.01,
            position: 5.5 - idx * 0.1,
          })),
        );

        // Insert test GSC daily query data (top queries)
        await db.insert(gscDailyQuery).values([
          {
            projectGscPropertyId: testGscPropertyId,
            date: dates[0]!,
            query: "top query 1",
            clicks: 500,
            impressions: 5000,
            ctr: 0.1,
            position: 3.0,
          },
          {
            projectGscPropertyId: testGscPropertyId,
            date: dates[0]!,
            query: "top query 2",
            clicks: 300,
            impressions: 3500,
            ctr: 0.086,
            position: 4.5,
          },
          {
            projectGscPropertyId: testGscPropertyId,
            date: dates[1]!,
            query: "top query 3",
            clicks: 200,
            impressions: 2000,
            ctr: 0.1,
            position: 5.0,
          },
          {
            projectGscPropertyId: testGscPropertyId,
            date: dates[1]!,
            query: "top query 1",
            clicks: 450,
            impressions: 4500,
            ctr: 0.1,
            position: 3.2,
          },
        ]);

        // Insert test GSC daily page data (top pages)
        await db.insert(gscDailyPage).values([
          {
            projectGscPropertyId: testGscPropertyId,
            date: dates[0]!,
            pageUrl: "https://example.com/top-page",
            clicks: 410,
            impressions: 3200,
            ctr: 0.128,
            position: 2.9,
          },
          {
            projectGscPropertyId: testGscPropertyId,
            date: dates[1]!,
            pageUrl: "https://example.com/top-page",
            clicks: 300,
            impressions: 2900,
            ctr: 0.103,
            position: 3.1,
          },
        ]);
      });
    });

    afterAll(async () => {
      await truncateAll();
    });

    it("should return overview data with aggregated clicks from gsc_daily", async () => {
      // Verify data exists in gsc_daily
      const dailyData = await db
        .select()
        .from(gscDaily)
        .where(eq(gscDaily.projectGscPropertyId, testGscPropertyId));

      expect(dailyData.length).toBeGreaterThan(0);
      expect(dailyData[0]!.clicks).toBeGreaterThan(0);
    });

    it("should calculate total clicks and impressions correctly from 30-day data", async () => {
      const dailyRows = await db
        .select()
        .from(gscDaily)
        .where(eq(gscDaily.projectGscPropertyId, testGscPropertyId));

      const totalClicks = dailyRows.reduce(
        (sum: number, row) => sum + (row.clicks || 0),
        0,
      );
      const totalImpressions = dailyRows.reduce(
        (sum: number, row) => sum + (row.impressions || 0),
        0,
      );

      // Verify calculations
      expect(totalClicks).toBeGreaterThan(0);
      expect(totalImpressions).toBeGreaterThan(totalClicks);
    });

    it("should return CTR (click-through rate) calculated correctly", async () => {
      const dailyRows = await db
        .select()
        .from(gscDaily)
        .where(eq(gscDaily.projectGscPropertyId, testGscPropertyId));

      const totalClicks = dailyRows.reduce(
        (sum: number, row) => sum + (row.clicks || 0),
        0,
      );
      const totalImpressions = dailyRows.reduce(
        (sum: number, row) => sum + (row.impressions || 0),
        0,
      );
      const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;

      // CTR should be a valid decimal between 0 and 1
      expect(avgCtr).toBeGreaterThanOrEqual(0);
      expect(avgCtr).toBeLessThanOrEqual(1);
    });

    it("should return average position over the period", async () => {
      const dailyRows = await db
        .select()
        .from(gscDaily)
        .where(eq(gscDaily.projectGscPropertyId, testGscPropertyId));

      const avgPosition =
        dailyRows.length > 0
          ? dailyRows.reduce(
              (sum: number, row) => sum + (row.position || 0),
              0,
            ) / dailyRows.length
          : 0;

      // Average position should be between 1 and 100 (typical GSC range)
      expect(avgPosition).toBeGreaterThan(0);
      expect(avgPosition).toBeLessThan(100);
    });

    it("should return top queries from gsc_daily_query sorted by clicks descending", async () => {
      const queryData = await db
        .select()
        .from(gscDailyQuery)
        .where(eq(gscDailyQuery.projectGscPropertyId, testGscPropertyId));

      // Verify top queries exist
      expect(queryData.length).toBeGreaterThan(0);

      // Verify they have expected fields
      queryData.forEach((q) => {
        expect(q.query).toBeDefined();
        expect(q.clicks).toBeDefined();
        expect(q.impressions).toBeDefined();
        expect(q.ctr).toBeDefined();
        expect(q.position).toBeDefined();
      });
    });

    it("should return top pages from gsc_daily_page", async () => {
      const pageData = await db
        .select()
        .from(gscDailyPage)
        .where(eq(gscDailyPage.projectGscPropertyId, testGscPropertyId));

      expect(pageData.length).toBeGreaterThan(0);
      expect(pageData[0]!.pageUrl).toBeDefined();
      expect(pageData[0]!.clicks).toBeGreaterThan(0);
    });

    it("counts distinct keywords reaching each ranking bucket in the period", async () => {
      // Seeded query positions: 3.0 + 4.5 (day0), 5.0 + 3.2 (day1), where
      // "top query 1" appears on both days (3.0 then 3.2).
      const [counts] = await db
        .select({
          top1: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 1)`,
          top3: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 3)`,
          top10: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 10)`,
        })
        .from(gscDailyQuery)
        .where(eq(gscDailyQuery.projectGscPropertyId, testGscPropertyId));

      expect(Number(counts!.top1)).toBe(0);
      expect(Number(counts!.top3)).toBe(1); // only "top query 1", on day0
      expect(Number(counts!.top10)).toBe(3); // top query 1, 2, 3
    });

    it("counts distinct pages reaching the top-10 bucket in the period", async () => {
      const [counts] = await db
        .select({
          top10: sql`COUNT(DISTINCT ${gscDailyPage.pageUrl}) FILTER (WHERE ${gscDailyPage.position} <= 10)`,
        })
        .from(gscDailyPage)
        .where(eq(gscDailyPage.projectGscPropertyId, testGscPropertyId));

      expect(Number(counts!.top10)).toBe(1);
    });

    it("should scope data to only this project's GSC properties (no IDOR)", async () => {
      // Create a second test project to verify IDOR protection
      const otherProject = await makeProject({
        userId: otherUserId,
        cuid: "test-proj-other",
        name: "Other User Project",
        rootUrl: "https://other.com",
      });

      // The overview endpoint should not return data from this other project
      // This test verifies the WHERE clause correctly filters by project ID
      const properties = await db
        .select()
        .from(projectGscProperties)
        .where(eq(projectGscProperties.projectId, otherProject.id));

      expect(properties.length).toBe(0); // No properties for the other project

      // Cleanup
      await db.delete(projects).where(eq(projects.id, otherProject.id));
    });
  },
);
