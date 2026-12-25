import { asc } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { serpKeywordFrequencyChanges } from "#server/db/schema.postgres";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import {
  createTrackedKeywords,
  updateTrackedKeywordActive,
} from "#server/services/serp/keyword-units";
import {
  bulkUpdateTrackedKeywordFetchFrequency,
  bulkUpdateTrackedKeywords,
  updateTrackedKeyword,
} from "#server/services/serp/writes";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const KEYWORD = "shared unit";

/** `from>to` of every logged switch, oldest first. */
const switches = async () =>
  (
    await db
      .select()
      .from(serpKeywordFrequencyChanges)
      .orderBy(asc(serpKeywordFrequencyChanges.id))
  ).map((row) => `${row.previousFrequency}>${row.fetchFrequency}`);

/** One weekly unit, tracked weekly by an owner's project. */
async function world() {
  const owner = await makeUser({ id: "switch-owner" });
  const project = await makeProject({ userId: owner.id });
  const unit = await makeSerpKeyword({
    keyword: KEYWORD,
    normalizedKeyword: KEYWORD,
    fetchFrequency: "medium",
  });
  const track = (projectId: number, fetchFrequency: string, active = true) =>
    makeTrackedKeyword({
      projectId,
      serpKeywordId: unit.id,
      keyword: KEYWORD,
      normalizedKeyword: KEYWORD,
      fetchFrequency,
      active,
    });
  return { owner, project, unit, track };
}

describeIntegration("every write that moves a unit's cadence logs it", () => {
  it("logs a single and a bulk cadence change, and no pause", async () => {
    await withCleanDb(async () => {
      const { project, track } = await world();
      const row = await track(project.id, "medium");

      await updateTrackedKeyword(project.id, row.cuid, {
        fetchFrequency: "high",
      });
      await bulkUpdateTrackedKeywordFetchFrequency(
        project.id,
        [row.cuid],
        "low",
      );
      await bulkUpdateTrackedKeywords(project.id, [row.cuid], {
        active: false,
      });
      await bulkUpdateTrackedKeywords(project.id, [row.cuid], { active: true });

      expect(await switches()).toEqual(["medium>high", "high>low"]);
    });
  });

  it("logs a second tracking that is switched on, off or added", async () => {
    await withCleanDb(async () => {
      const { owner, project, unit, track } = await world();
      await track(project.id, "medium");
      const second = await makeProject({ userId: owner.id });
      const daily = await track(second.id, "high", false);

      await updateTrackedKeywordActive(daily.id, true);
      await updateTrackedKeywordActive(daily.id, false);
      const third = await makeProject({ userId: owner.id });
      await createTrackedKeywords(third.id, [KEYWORD], {
        locationCode: unit.locationCode,
        languageCode: unit.languageCode,
        fetchFrequency: "high",
      });

      expect(await switches()).toEqual([
        "medium>high",
        "high>medium",
        "medium>high",
      ]);
    });
  });

  it("logs nothing when the owner's quota refuses the change", async () => {
    await withCleanDb(async () => {
      const { owner, project, track } = await world();
      const row = await track(project.id, "medium");
      await quotaRepo.upsertWeeklyMeasurements(owner.id, 1, owner.id);

      await expect(
        updateTrackedKeyword(project.id, row.cuid, { fetchFrequency: "high" }),
      ).rejects.toMatchObject({ statusCode: 409 });

      expect(await switches()).toEqual([]);
    });
  });
});
