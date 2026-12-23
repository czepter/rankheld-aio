import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  projects,
  serpKeywordFrequencyChanges,
} from "#server/db/schema.postgres";
import * as frequencyChangeRepo from "#server/repositories/serp-keyword-frequency-change.repo";
import * as repo from "#server/repositories/serp-keyword.repo";
import {
  makeKeywordSearchVolume,
  makeMeasurableSerpKeyword,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("serp-keyword.repo", () => {
  it("insertIgnoringDuplicate no-ops on an existing unit, findByUnit finds it", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
        locationCode: 2276,
        languageCode: "de",
        device: "desktop",
      });

      const inserted = await repo.insertIgnoringDuplicate({
        keyword: "shoes",
        normalizedKeyword: "shoes",
        locationCode: 2276,
        languageCode: "de",
        device: "desktop",
      });
      expect(inserted).toBeUndefined();

      const found = await repo.findByUnit("shoes", 2276, "de", "desktop");
      expect(found?.id).toBe(unit.id);
    });
  });

  it("findByIds returns [] without querying when ids is empty", async () => {
    await withCleanDb(async () => {
      const selectSpy = vi.spyOn(db, "select");

      const rows = await repo.findByIds([]);

      expect(rows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });

  it("findVolumesByNormalizedKeywords excludes another unit's volume row", async () => {
    await withCleanDb(async () => {
      await makeKeywordSearchVolume({
        normalizedKeyword: "shoes",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1000,
      });
      await makeKeywordSearchVolume({
        normalizedKeyword: "boots",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 500,
      });

      const rows = await repo.findVolumesByNormalizedKeywords(["shoes"]);

      expect(rows.map((r) => r.normalizedKeyword)).toEqual(["shoes"]);
    });
  });

  it("selectPendingVolumeUnits excludes a unit that already has a current-month volume row", async () => {
    await withCleanDb(async () => {
      await makeMeasurableSerpKeyword({
        keyword: "pending",
        normalizedKeyword: "pending",
        locationCode: 2276,
        languageCode: "de",
        active: true,
      });
      await makeMeasurableSerpKeyword({
        keyword: "covered",
        normalizedKeyword: "covered",
        locationCode: 2276,
        languageCode: "de",
        active: true,
      });
      await makeKeywordSearchVolume({
        normalizedKeyword: "covered",
        locationCode: 2276,
        languageCode: "de",
        fetchedAt: new Date(),
      });

      const rows = await repo.selectPendingVolumeUnits();

      expect(rows.map((r) => r.normalizedKeyword)).toEqual(["pending"]);
    });
  });

  /**
   * Units in the states FM10 distinguishes. "Measured" means a planner may
   * spend a query on it: not admin-paused AND at least one active tracking.
   */
  async function makeUnitStates() {
    const owner = await makeUser();
    const projectA = await makeProject({ userId: owner.id });
    const projectB = await makeProject({ userId: owner.id });
    const track = (
      projectId: number,
      unit: { id: number },
      keyword: string,
      active: boolean,
    ) =>
      makeTrackedKeyword({
        projectId,
        serpKeywordId: unit.id,
        keyword,
        normalizedKeyword: keyword,
        active,
      });

    const tracked = await makeSerpKeyword({
      keyword: "tracked",
      normalizedKeyword: "tracked",
    });
    await track(projectA.id, tracked, "tracked", true);

    const onlyPaused = await makeSerpKeyword({
      keyword: "only paused",
      normalizedKeyword: "only paused",
    });
    await track(projectA.id, onlyPaused, "only paused", false);

    const orphan = await makeSerpKeyword({
      keyword: "orphan",
      normalizedKeyword: "orphan",
    });

    const adminPaused = await makeSerpKeyword({
      keyword: "admin paused",
      normalizedKeyword: "admin paused",
      active: false,
    });
    await track(projectA.id, adminPaused, "admin paused", true);

    const shared = await makeSerpKeyword({
      keyword: "shared",
      normalizedKeyword: "shared",
    });
    await track(projectA.id, shared, "shared", false);
    await track(projectB.id, shared, "shared", true);

    return { tracked, onlyPaused, orphan, adminPaused, shared };
  }

  it("findAllMeasurable leaves out units with only paused trackings, no tracking at all, or an admin pause", async () => {
    await withCleanDb(async () => {
      const units = await makeUnitStates();

      const rows = await repo.findAllMeasurable();

      expect(rows.map((r) => r.id).sort()).toEqual(
        [units.tracked.id, units.shared.id].sort(),
      );
    });
  });

  it("findMeasurableByIds needs an active tracking but ignores the admin pause", async () => {
    await withCleanDb(async () => {
      const units = await makeUnitStates();

      const rows = await repo.findMeasurableByIds([
        units.tracked.id,
        units.onlyPaused.id,
        units.orphan.id,
        units.adminPaused.id,
        units.shared.id,
      ]);

      expect(rows.map((r) => r.id).sort()).toEqual(
        [units.tracked.id, units.adminPaused.id, units.shared.id].sort(),
      );
      expect(await repo.findMeasurableByIds([])).toEqual([]);
    });
  });

  it("selectPendingVolumeUnits skips units that are not measurable", async () => {
    await withCleanDb(async () => {
      await makeUnitStates();

      const rows = await repo.selectPendingVolumeUnits();

      expect(rows.map((r) => r.normalizedKeyword).sort()).toEqual([
        "shared",
        "tracked",
      ]);
    });
  });

  it("a deleted project leaves its unit orphaned and out of findAllMeasurable", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const unit = await makeSerpKeyword({
        keyword: "gone",
        normalizedKeyword: "gone",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "gone",
        normalizedKeyword: "gone",
      });
      expect((await repo.findAllMeasurable()).map((r) => r.id)).toEqual([
        unit.id,
      ]);

      await db.delete(projects).where(eq(projects.id, project.id));

      expect(await repo.findAllMeasurable()).toEqual([]);
      // the unit itself stays, with its admin flag untouched
      expect((await repo.findById(unit.id))?.active).toBe(true);
    });
  });

  it("updateFetchFrequency logs a real switch and nothing for the same value", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
        fetchFrequency: "medium",
      });

      await repo.updateFetchFrequency(unit.id, "medium");
      expect(
        await frequencyChangeRepo.listSince([unit.id], "2000-01-01"),
      ).toEqual([]);

      // Concurrent callers wait on the row lock, so only one of them switches.
      await Promise.all([
        repo.updateFetchFrequency(unit.id, "high"),
        repo.updateFetchFrequency(unit.id, "high"),
      ]);

      expect((await repo.findById(unit.id))?.fetchFrequency).toBe("high");
      expect(
        await frequencyChangeRepo.listSince([unit.id], "2000-01-01"),
      ).toEqual([
        {
          serpKeywordId: unit.id,
          previousFrequency: "medium",
          changedAt: expect.any(Date),
        },
      ]);
    });
  });

  it("listSince returns the units' switches from the start of the day, oldest first", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });
      const other = await makeSerpKeyword({
        keyword: "boots",
        normalizedKeyword: "boots",
      });
      await db.insert(serpKeywordFrequencyChanges).values(
        [
          [unit.id, "high", "2026-10-22T18:45:00Z"],
          [unit.id, "low", "2026-10-21T23:59:59Z"],
          [unit.id, "medium", "2026-10-22T00:00:00Z"],
          [other.id, "low", "2026-10-23T00:00:00Z"],
        ].map(([serpKeywordId, previousFrequency, at]) => ({
          serpKeywordId: serpKeywordId as number,
          previousFrequency: previousFrequency as string,
          fetchFrequency: "high",
          changedAt: new Date(at as string),
        })),
      );

      const rows = await frequencyChangeRepo.listSince([unit.id], "2026-10-22");

      expect(rows.map((r) => r.previousFrequency)).toEqual(["medium", "high"]);
      expect(await frequencyChangeRepo.listSince([], "2026-10-22")).toEqual([]);
    });
  });
});
