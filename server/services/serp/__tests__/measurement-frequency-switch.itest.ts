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
});
