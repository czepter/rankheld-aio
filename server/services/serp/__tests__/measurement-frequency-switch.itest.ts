import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  serpKeywordFrequencyChanges,
  serpKeywords,
} from "#server/db/schema.postgres";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import { fillMissingMeasurements } from "#server/services/serp/measurement";
import { makeMeasurableSerpKeyword } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

async function unitSince(keyword: string, fetchFrequency: string) {
  const unit = await makeMeasurableSerpKeyword({
    keyword,
    normalizedKeyword: keyword,
    fetchFrequency,
    activatedAt: new Date("2026-09-01T00:00:00Z"),
  });
  await db
    .update(serpKeywords)
    .set({ createdAt: new Date("2026-09-01T00:00:00Z") })
    .where(eq(serpKeywords.id, unit.id));
  return unit.id;
}

async function measuredOn(serpKeywordId: number, date: string) {
  await serpMeasurementRepo.insertIgnoringDuplicates([
    {
      serpKeywordId,
      date,
      status: "ok",
      depthRequested: 100,
      pagesRequested: 10,
      pagesOk: 10,
      provider: "dataforseo",
      providerTaskId: `t-${serpKeywordId}-${date}`,
      startedAt: new Date(`${date}T04:00:00Z`),
      finishedAt: new Date(`${date}T04:05:00Z`),
      retryCount: 0,
    },
  ]);
}

async function placeholderDates(serpKeywordId: number) {
  const rows = await serpMeasurementRepo.listByUnitsInRange(
    [serpKeywordId],
    "2026-10-01",
    "2026-10-31",
  );
  return rows.filter((r) => r.providerTaskId === null).map((r) => r.date);
}

describeIntegration("fillMissingMeasurements after a cadence switch", () => {
  it("writes no placeholders for the weekly days before a switch to daily", async () => {
    await withCleanDb(async () => {
      const unit = await makeMeasurableSerpKeyword({
        keyword: "switched",
        normalizedKeyword: "switched",
        fetchFrequency: "high",
        activatedAt: new Date("2026-09-01T00:00:00Z"),
      });
      await db
        .update(serpKeywords)
        .set({ createdAt: new Date("2026-09-01T00:00:00Z") })
        .where(eq(serpKeywords.id, unit.id));
      // the weekly run of 10-18, then the switch on 10-22
      await serpMeasurementRepo.insertIgnoringDuplicates([
        {
          serpKeywordId: unit.id,
          date: "2026-10-18",
          status: "ok",
          depthRequested: 100,
          pagesRequested: 10,
          pagesOk: 10,
          provider: "dataforseo",
          providerTaskId: "t-weekly",
          startedAt: new Date("2026-10-18T04:00:00Z"),
          finishedAt: new Date("2026-10-18T04:05:00Z"),
          retryCount: 0,
        },
      ]);
      await db.insert(serpKeywordFrequencyChanges).values({
        serpKeywordId: unit.id,
        previousFrequency: "medium",
        fetchFrequency: "high",
        changedAt: new Date("2026-10-22T18:45:00Z"),
      });

      // closed days: 10-19 to 10-21, then 10-21 to 10-23
      await fillMissingMeasurements(new Date("2026-10-22T12:00:00Z"));
      await fillMissingMeasurements(new Date("2026-10-24T12:00:00Z"));

      const rows = await serpMeasurementRepo.listByUnitsInRange(
        [unit.id],
        "2026-10-19",
        "2026-10-31",
      );
      expect(rows.map((r) => r.date)).toEqual(["2026-10-23"]);
    });
  });

  it("judges the days before a switch from daily to weekly as daily, and the days after as weekly", async () => {
    await withCleanDb(async () => {
      const unit = await unitSince("slowed", "medium");
      for (const date of ["2026-10-14", "2026-10-15", "2026-10-16"]) {
        await measuredOn(unit, date);
      }
      // 10-17 and 10-18 are missed daily runs; the switch comes on 10-19.
      await measuredOn(unit, "2026-10-19");
      await db.insert(serpKeywordFrequencyChanges).values({
        serpKeywordId: unit,
        previousFrequency: "high",
        fetchFrequency: "medium",
        changedAt: new Date("2026-10-19T18:00:00Z"),
      });

      for (const now of [
        "2026-10-19T12:00:00Z",
        "2026-10-22T12:00:00Z",
        "2026-10-25T12:00:00Z",
      ]) {
        await fillMissingMeasurements(new Date(now));
      }

      expect(await placeholderDates(unit)).toEqual([
        "2026-10-17",
        "2026-10-18",
      ]);
    });
  });
});

describeIntegration("fillMissingMeasurements and a late weekly run", () => {
  it("writes nothing for a weekly run that came the day after", async () => {
    await withCleanDb(async () => {
      const unit = await unitSince("late", "medium");
      await measuredOn(unit, "2026-10-08");
      // due on 10-15, measured on 10-16
      await fillMissingMeasurements(new Date("2026-10-16T12:00:00Z"));
      await measuredOn(unit, "2026-10-16");
      await fillMissingMeasurements(new Date("2026-10-17T12:00:00Z"));
      await fillMissingMeasurements(new Date("2026-10-18T12:00:00Z"));

      expect(await placeholderDates(unit)).toEqual([]);
    });
  });

  it("flags both days when the run came neither on the day nor the day after", async () => {
    await withCleanDb(async () => {
      const unit = await unitSince("missed", "medium");
      await measuredOn(unit, "2026-10-08");
      await fillMissingMeasurements(new Date("2026-10-16T12:00:00Z"));
      expect(await placeholderDates(unit)).toEqual([]);
      await fillMissingMeasurements(new Date("2026-10-17T12:00:00Z"));

      expect(await placeholderDates(unit)).toEqual([
        "2026-10-15",
        "2026-10-16",
      ]);
    });
  });
});
