import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "#server/db";
import {
  serpKeywordFrequencyChanges,
  serpKeywords,
  serpRankings,
  serpTaskLog,
} from "#server/db/schema.postgres";
import type { serpMeasurements } from "#server/db/schema.postgres";
import * as repo from "#server/repositories/serp-measurement.repo";
import {
  makeMeasurableSerpKeyword,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const AT = new Date("2026-10-05T04:00:00Z");
const LONG_AGO = new Date("2026-08-01T00:00:00Z");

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
  describe("recordMeasuredResult: the day's SERP follows the measurement", () => {
    const record = (
      serpKeywordId: number,
      status: "ok" | "partial",
      taskId: string,
    ) =>
      repo.recordMeasuredResult({
        ranking: {
          ...ranking(serpKeywordId, "2026-10-05"),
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
          providerTaskId: taskId,
          rawStorageKey: `${taskId}.json`,
        },
        measurement: measurement(serpKeywordId, "2026-10-05", {
          status,
          providerTaskId: taskId,
        }),
        providerTaskId: taskId,
        measuredAt: AT,
      });

    const storedTaskIds = async (serpKeywordId: number) => {
      const [row] = await db
        .select()
        .from(serpRankings)
        .where(eq(serpRankings.serpKeywordId, serpKeywordId));
      const day = await repo.findByUnitDate(serpKeywordId, "2026-10-05");
      return {
        ranking: row?.providerTaskId,
        measurement: day?.providerTaskId,
      };
    };

    it.each([
      ["ok", "partial", "first"],
      ["partial", "ok", "second"],
      ["ok", "ok", "second"],
      ["partial", "partial", "second"],
    ] as const)("%s then %s keeps the %s result", async (a, b, kept) => {
      await withCleanDb(async () => {
        const unit = await makeSerpKeyword({
          keyword: "k",
          normalizedKeyword: "k",
        });
        await db.insert(serpTaskLog).values([
          { serpKeywordId: unit.id, providerTaskId: "first" },
          { serpKeywordId: unit.id, providerTaskId: "second" },
        ]);

        await record(unit.id, a, "first");
        await record(unit.id, b, "second");

        expect(await storedTaskIds(unit.id)).toEqual({
          ranking: kept,
          measurement: kept,
        });
        // The second task is closed either way, or it would block the unit.
        const logs = await db.select().from(serpTaskLog);
        expect(logs.every((row) => row.retrievedAt !== null)).toBe(true);
      });
    });
  });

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

  it("listActiveUnitsLackingRowOn finds only measurable units without a row that day", async () => {
    await withCleanDb(async () => {
      const lacking = await makeMeasurableSerpKeyword({
        keyword: "lacking",
        normalizedKeyword: "lacking",
        fetchFrequency: "high",
        activatedAt: LONG_AGO,
      });
      const measured = await makeMeasurableSerpKeyword({
        keyword: "measured",
        normalizedKeyword: "measured",
        activatedAt: LONG_AGO,
      });
      const legacy = await makeMeasurableSerpKeyword({
        keyword: "legacy",
        normalizedKeyword: "legacy",
        activatedAt: LONG_AGO,
      });
      const inactive = await makeMeasurableSerpKeyword({
        keyword: "inactive",
        normalizedKeyword: "inactive",
        active: false,
        activatedAt: LONG_AGO,
      });
      const young = await makeMeasurableSerpKeyword({
        keyword: "young",
        normalizedKeyword: "young",
        activatedAt: LONG_AGO,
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

  it("listActiveUnitsLackingRowOn reports the cadence in force on the day", async () => {
    await withCleanDb(async () => {
      const unit = await makeMeasurableSerpKeyword({
        keyword: "switched",
        normalizedKeyword: "switched",
        fetchFrequency: "high",
        activatedAt: LONG_AGO,
      });
      await db
        .update(serpKeywords)
        .set({ createdAt: new Date("2026-09-01T00:00:00Z") });
      await db.insert(serpKeywordFrequencyChanges).values([
        {
          serpKeywordId: unit.id,
          previousFrequency: "low",
          fetchFrequency: "medium",
          changedAt: new Date("2026-10-10T12:00:00Z"),
        },
        {
          serpKeywordId: unit.id,
          previousFrequency: "medium",
          fetchFrequency: "high",
          changedAt: new Date("2026-10-22T18:45:00Z"),
        },
      ]);

      const cadence = async (date: string) =>
        (await repo.listActiveUnitsLackingRowOn(date))[0]?.fetchFrequency;
      expect(await cadence("2026-10-10")).toBe("low");
      expect(await cadence("2026-10-11")).toBe("medium");
      expect(await cadence("2026-10-22")).toBe("medium");
      expect(await cadence("2026-10-23")).toBe("high");
    });
  });

  describe("listActiveUnitsLackingRowOn after a pause", () => {
    // 2026-10-05 is the checked day. Created long before, so the unit counts
    // as old enough; only the tracking decides here.
    async function lackingIds(
      input: Parameters<typeof makeMeasurableSerpKeyword>[0],
    ) {
      const unit = await makeMeasurableSerpKeyword({
        fetchFrequency: "high",
        ...input,
      });
      await db
        .update(serpKeywords)
        .set({ createdAt: new Date("2026-09-01T00:00:00Z") })
        .where(eq(serpKeywords.id, unit.id));
      const rows = await repo.listActiveUnitsLackingRowOn("2026-10-05");
      return { id: unit.id, found: rows.map((r) => r.id) };
    }

    it("writes no placeholder for a unit whose trackings are all paused", async () => {
      await withCleanDb(async () => {
        const { id, found } = await lackingIds({
          keyword: "dormant",
          normalizedKeyword: "dormant",
          trackingActive: false,
          activatedAt: LONG_AGO,
        });
        expect(found).not.toContain(id);
      });
    });

    it("writes no placeholder for a unit that nobody tracks", async () => {
      await withCleanDb(async () => {
        const orphan = await makeSerpKeyword({
          keyword: "orphan",
          normalizedKeyword: "orphan",
          fetchFrequency: "high",
        });
        await db
          .update(serpKeywords)
          .set({ createdAt: new Date("2026-09-01T00:00:00Z") });
        const rows = await repo.listActiveUnitsLackingRowOn("2026-10-05");
        expect(rows.map((r) => r.id)).not.toContain(orphan.id);
      });
    });

    it("counts the days after the reactivation, not the day itself or earlier", async () => {
      await withCleanDb(async () => {
        // reactivated during the checked day: the 04:00 run did not know it
        const sameDay = await lackingIds({
          keyword: "same day",
          normalizedKeyword: "same day",
          activatedAt: new Date("2026-10-05T15:30:00Z"),
        });
        expect(sameDay.found).not.toContain(sameDay.id);

        // reactivated after the checked day: its pause covered the whole day
        const later = await lackingIds({
          keyword: "later",
          normalizedKeyword: "later",
          activatedAt: new Date("2026-10-06T02:00:00Z"),
        });
        expect(later.found).not.toContain(later.id);

        // reactivated the day before: the checked day is due again
        const dayBefore = await lackingIds({
          keyword: "day before",
          normalizedKeyword: "day before",
          activatedAt: new Date("2026-10-04T23:59:00Z"),
        });
        expect(dayBefore.found).toContain(dayBefore.id);
      });
    });

    it("still counts a unit that one project pauses while another tracks it", async () => {
      await withCleanDb(async () => {
        const first = await lackingIds({
          keyword: "shared",
          normalizedKeyword: "shared",
          trackingActive: false,
          activatedAt: LONG_AGO,
        });
        expect(first.found).not.toContain(first.id);

        // a second, active tracking of the same unit makes it measured again
        const { id } = first;
        const owner = await makeUser();
        const project = await makeProject({ userId: owner.id });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: id,
          keyword: "shared",
          normalizedKeyword: "shared",
          activatedAt: LONG_AGO,
        });
        const rows = await repo.listActiveUnitsLackingRowOn("2026-10-05");
        expect(rows.map((r) => r.id)).toContain(id);
      });
    });
  });
});
