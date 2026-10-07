import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { serpKeywords, serpTaskLog } from "#server/db/schema.postgres";
import type { serpMeasurements } from "#server/db/schema.postgres";
import * as repo from "#server/repositories/serp-measurement.repo";
import { makeSerpKeyword, makeSerpRanking } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const AT = new Date("2026-10-05T04:00:00Z");

function measurement(
  serpKeywordId: number,
  date: string,
  overrides: Partial<typeof serpMeasurements.$inferInsert> = {},
): typeof serpMeasurements.$inferInsert {
  return {
    serpKeywordId,
    date,
    status: "ok",
    depthRequested: 20,
    depthFetched: 20,
    pagesRequested: 2,
    pagesOk: 2,
    failedPages: [],
    provider: "dataforseo",
    providerTaskId: "task-1",
    errorCode: null,
    errorMessage: null,
    retryCount: 0,
    startedAt: AT,
    finishedAt: AT,
    ...overrides,
  };
}

const ranking = (serpKeywordId: number, date: string) => ({
  serpKeywordId,
  date,
  items: [{ rank: 1, url: "https://e.com", domain: "e.com", title: "t" }],
});

describeIntegration("serp-measurement.repo", () => {
  it("recordMeasuredResult writes ranking, measurement and last_measured_at together", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "k",
        normalizedKeyword: "k",
      });
      await db
        .insert(serpTaskLog)
        .values({ serpKeywordId: unit.id, providerTaskId: "task-1" });

      await repo.recordMeasuredResult({
        ranking: {
          ...ranking(unit.id, "2026-10-05"),
          features: [],
          featureItems: [],
          resultCount: 1,
          seResultsCount: null,
          checkUrl: null,
          itemTypes: [],
          spellCorrection: null,
          refinementChips: [],
          topDomain: "e.com",
          topDomainRank: 1,
          providerTaskId: "task-1",
          rawStorageKey: null,
        },
        measurement: measurement(unit.id, "2026-10-05"),
        providerTaskId: "task-1",
        measuredAt: AT,
      });

      const stored = await repo.findByUnitDate(unit.id, "2026-10-05");
      expect(stored).toMatchObject({ status: "ok", depthFetched: 20 });
      const [logRow] = await db
        .select()
        .from(serpTaskLog)
        .where(eq(serpTaskLog.providerTaskId, "task-1"));
      expect(logRow!.retrievedAt).not.toBeNull();
      const [unitRow] = await db
        .select()
        .from(serpKeywords)
        .where(eq(serpKeywords.id, unit.id));
      expect(unitRow!.lastMeasuredAt).toEqual(AT);
    });
  });

  it("a failed row never overwrites a real result, but a real result replaces a failure", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "k",
        normalizedKeyword: "k",
      });

      await repo.recordFailedResult({
        measurement: measurement(unit.id, "2026-10-05", {
          status: "failed",
          depthFetched: 0,
          errorCode: "timeout",
        }),
        providerTaskId: null,
      });
      expect((await repo.findByUnitDate(unit.id, "2026-10-05"))!.status).toBe(
        "failed",
      );

      await repo.recordMeasuredResult({
        ranking: null,
        measurement: measurement(unit.id, "2026-10-05"),
        providerTaskId: null,
        measuredAt: AT,
      });
      expect((await repo.findByUnitDate(unit.id, "2026-10-05"))!.status).toBe(
        "ok",
      );

      await repo.recordFailedResult({
        measurement: measurement(unit.id, "2026-10-05", {
          status: "failed",
          depthFetched: 0,
        }),
        providerTaskId: null,
      });
      expect((await repo.findByUnitDate(unit.id, "2026-10-05"))!.status).toBe(
        "ok",
      );
    });
  });

  it("partial beats failed but loses to ok", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "k",
        normalizedKeyword: "k",
      });
      const put = (status: string, depthFetched: number) =>
        repo.recordFailedResult({
          measurement: measurement(unit.id, "2026-10-05", {
            status,
            depthFetched,
          }),
          providerTaskId: null,
        });

      await put("failed", 0);
      await put("partial", 10);
      expect((await repo.findByUnitDate(unit.id, "2026-10-05"))!.status).toBe(
        "partial",
      );
      await put("ok", 20);
      await put("partial", 10);
      expect((await repo.findByUnitDate(unit.id, "2026-10-05"))!.status).toBe(
        "ok",
      );
    });
  });

  it("insertIgnoringDuplicates never replaces an existing row", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "k",
        normalizedKeyword: "k",
      });
      await repo.recordMeasuredResult({
        ranking: null,
        measurement: measurement(unit.id, "2026-10-05"),
        providerTaskId: null,
        measuredAt: AT,
      });

      const inserted = await repo.insertIgnoringDuplicates([
        measurement(unit.id, "2026-10-05", { status: "failed" }),
        measurement(unit.id, "2026-10-06", { status: "failed" }),
      ]);

      expect(inserted).toBe(1);
      expect((await repo.findByUnitDate(unit.id, "2026-10-05"))!.status).toBe(
        "ok",
      );
    });
  });

  it("listActiveUnitsLackingRowOn finds only active units without a row that day", async () => {
    await withCleanDb(async () => {
      const lacking = await makeSerpKeyword({
        keyword: "lacking",
        normalizedKeyword: "lacking",
        fetchFrequency: "high",
      });
      const measured = await makeSerpKeyword({
        keyword: "measured",
        normalizedKeyword: "measured",
      });
      const legacy = await makeSerpKeyword({
        keyword: "legacy",
        normalizedKeyword: "legacy",
      });
      const inactive = await makeSerpKeyword({
        keyword: "inactive",
        normalizedKeyword: "inactive",
        active: false,
      });
      const young = await makeSerpKeyword({
        keyword: "young",
        normalizedKeyword: "young",
      });
      // created before the checked day, except "young"
      await db
        .update(serpKeywords)
        .set({ createdAt: new Date("2026-09-01T00:00:00Z") });
      await db
        .update(serpKeywords)
        .set({ createdAt: new Date("2026-10-20T00:00:00Z") })
        .where(eq(serpKeywords.id, young.id));

      await repo.recordMeasuredResult({
        ranking: null,
        measurement: measurement(measured.id, "2026-10-05"),
        providerTaskId: null,
        measuredAt: AT,
      });
      await makeSerpRanking(ranking(legacy.id, "2026-10-05"));
      // an earlier real row for `lacking`, plus an earlier placeholder that
      // must NOT count as "last due"
      await makeSerpRanking(ranking(lacking.id, "2026-10-01"));
      await repo.insertIgnoringDuplicates([
        measurement(lacking.id, "2026-10-03", {
          status: "failed",
          providerTaskId: null,
        }),
      ]);

      const rows = await repo.listActiveUnitsLackingRowOn("2026-10-05");

      expect(rows.map((r) => r.id)).toEqual([lacking.id]);
      expect(rows[0]).toMatchObject({
        fetchFrequency: "high",
        lastRowDate: "2026-10-01",
      });
      expect([inactive.id, young.id]).not.toContain(rows[0]!.id);
    });
  });
});
