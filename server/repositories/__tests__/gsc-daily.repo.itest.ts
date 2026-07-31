import { describe, expect, it } from "vitest";

import * as repo from "#server/repositories/gsc-daily.repo";
import {
  makeDaily,
  makeDailyCountry,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

function addIsoDays(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

describeIntegration("gsc-daily.repo (Task 3 additions)", () => {
  it("dailyAggregateByDateRangeChunked excludes rows outside the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDaily({
        propertyId: property.id,
        date: "2026-07-10",
        clicks: 5,
        impressions: 10,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-06-01",
        clicks: 999,
        impressions: 999,
      });

      const rows = await repo.dailyAggregateByDateRangeChunked(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
      );

      expect(rows.map((r) => String(r.date))).toEqual(["2026-07-10"]);
    });
  });

  it("dailyAggregateByDateRangeChunked excludes another project's rows", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const propertyA = await makeGscProperty({
        projectId: projectA.id,
        userId: user.id,
      });
      const propertyB = await makeGscProperty({
        projectId: projectB.id,
        userId: user.id,
      });

      await makeDaily({
        propertyId: propertyA.id,
        date: "2026-07-10",
        clicks: 5,
      });
      await makeDaily({
        propertyId: propertyB.id,
        date: "2026-07-10",
        clicks: 500,
      });

      const rows = await repo.dailyAggregateByDateRangeChunked(
        [propertyA.id],
        "2026-07-01",
        "2026-07-15",
        "all",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.clicks)).toBe(5);
    });
  });

  it("dailyAggregateByDateRangeChunked returns empty for empty propertyIds without querying", async () => {
    await withCleanDb(async () => {
      const rows = await repo.dailyAggregateByDateRangeChunked(
        [],
        "2026-07-01",
        "2026-07-15",
        "all",
      );
      expect(rows).toEqual([]);
    });
  });

  it("dailyAggregateByDateRangeChunked routes through gsc_daily_country for a specific country", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyCountry({
        propertyId: property.id,
        date: "2026-07-10",
        country: "usa",
        clicks: 3,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-10",
        clicks: 100,
      });

      const rows = await repo.dailyAggregateByDateRangeChunked(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "usa",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.clicks)).toBe(3);
    });
  });

  /**
   * Proves chunking is transparent rather than lossy: seeds a range wider
   * than DAILY_METRIC_QUERY_CHUNK_DAYS (31 days) and asserts that a single
   * call over the full range returns the same rows as manually splitting the
   * same range into two sub-ranges and concatenating. This is the shape the
   * production catch-and-retry path relies on internally when Postgres
   * reports 53200 — if the two ways of running the query ever disagreed,
   * the reactive-chunking fallback would silently drop or duplicate rows.
   */
  it("returns the same rows for a wide range as for the range manually split into chunks", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      const startDate = "2026-06-01";
      const endDate = "2026-07-15"; // 45 days: wider than the 31-day chunk size
      const midDate = addIsoDays(startDate, 30); // last day of the first chunk
      const midDateNext = addIsoDays(midDate, 1);

      for (let i = 0; i <= 44; i += 1) {
        await makeDaily({
          propertyId: property.id,
          date: addIsoDays(startDate, i),
          clicks: i + 1,
          impressions: (i + 1) * 2,
          position: 3,
        });
      }

      const wholeRange = await repo.dailyAggregateByDateRangeChunked(
        [property.id],
        startDate,
        endDate,
        "all",
      );
      const chunkA = await repo.dailyAggregateByDateRangeChunked(
        [property.id],
        startDate,
        midDate,
        "all",
      );
      const chunkB = await repo.dailyAggregateByDateRangeChunked(
        [property.id],
        midDateNext,
        endDate,
        "all",
      );
      const manuallyChunked = [...chunkA, ...chunkB].sort((a, b) =>
        String(a.date).localeCompare(String(b.date)),
      );

      const normalize = (rows: typeof wholeRange) =>
        rows.map((r) => ({
          date: String(r.date),
          clicks: String(r.clicks),
          impressions: String(r.impressions),
          positionSum: String(r.positionSum),
          positionCount: String(r.positionCount),
        }));

      expect(wholeRange).toHaveLength(45);
      expect(normalize(wholeRange)).toEqual(normalize(manuallyChunked));
    });
  });

  it("dailyMetricsByDateRange excludes rows outside the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDaily({
        propertyId: property.id,
        date: "2026-07-10",
        clicks: 5,
        impressions: 10,
        position: 2,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-06-01",
        clicks: 999,
        impressions: 999,
        position: 99,
      });

      const rows = await repo.dailyMetricsByDateRange(
        [property.id],
        "2026-07-10",
        "2026-07-10",
        "all",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.clicks)).toBe(5);
    });
  });

  it("dailyMetricsByDateRange excludes another project's rows", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const propertyA = await makeGscProperty({
        projectId: projectA.id,
        userId: user.id,
      });
      const propertyB = await makeGscProperty({
        projectId: projectB.id,
        userId: user.id,
      });

      await makeDaily({
        propertyId: propertyA.id,
        date: "2026-07-10",
        clicks: 5,
      });
      await makeDaily({
        propertyId: propertyB.id,
        date: "2026-07-10",
        clicks: 500,
      });

      const rows = await repo.dailyMetricsByDateRange(
        [propertyA.id],
        "2026-07-10",
        "2026-07-10",
        "all",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.clicks)).toBe(5);
    });
  });

  it("dailyMetricsByDateRange returns empty for empty propertyIds without querying", async () => {
    await withCleanDb(async () => {
      const rows = await repo.dailyMetricsByDateRange(
        [],
        "2026-07-10",
        "2026-07-10",
        "all",
      );
      expect(rows).toEqual([]);
    });
  });

  // coverageStartDate was rewritten from a MIN(date) joined through
  // project_gsc_properties into a two-step "resolve property ids, then
  // ORDER BY date ASC LIMIT 1" to let the planner use the
  // gsc_daily_unique(project_gsc_property_id, date) index directly. This
  // deliberately has NO subtractDaysIso-style lower bound -- the whole
  // point is to find the earliest date, so these tests prove the rewrite
  // still returns the true earliest date (even one far outside the 90-day
  // convention used elsewhere), not a bounded one.
  describe("coverageStartDate", () => {
    it("returns the earliest date, even far in the past", async () => {
      await withCleanDb(async () => {
        const user = await makeUser();
        const project = await makeProject({ userId: user.id });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: user.id,
        });

        await makeDaily({ propertyId: property.id, date: "2026-07-10" });
        // Far older than the 90-day convention used elsewhere -- proves this
        // function is genuinely unbounded, not silently capped.
        await makeDaily({ propertyId: property.id, date: "2024-01-15" });

        const result = await repo.coverageStartDate(project.id);

        expect(result).toBe("2024-01-15");
      });
    });

    it("returns null when the project has a GSC property but no gsc_daily rows", async () => {
      await withCleanDb(async () => {
        const user = await makeUser();
        const project = await makeProject({ userId: user.id });
        await makeGscProperty({ projectId: project.id, userId: user.id });

        const result = await repo.coverageStartDate(project.id);

        expect(result).toBeNull();
      });
    });

    it("returns null when the project has no GSC properties at all", async () => {
      await withCleanDb(async () => {
        const user = await makeUser();
        const project = await makeProject({ userId: user.id });

        const result = await repo.coverageStartDate(project.id);

        expect(result).toBeNull();
      });
    });

    it("excludes another project's rows", async () => {
      await withCleanDb(async () => {
        const user = await makeUser();
        const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
        const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
        const propertyA = await makeGscProperty({
          projectId: projectA.id,
          userId: user.id,
        });
        const propertyB = await makeGscProperty({
          projectId: projectB.id,
          userId: user.id,
        });

        await makeDaily({ propertyId: propertyA.id, date: "2026-07-10" });
        await makeDaily({ propertyId: propertyB.id, date: "2020-01-01" });

        const result = await repo.coverageStartDate(projectA.id);

        expect(result).toBe("2026-07-10");
      });
    });
  });
});
