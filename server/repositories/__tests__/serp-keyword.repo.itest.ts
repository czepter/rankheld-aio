import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/serp-keyword.repo";
import {
  makeKeywordSearchVolume,
  makeSerpKeyword,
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
      await makeSerpKeyword({
        keyword: "pending",
        normalizedKeyword: "pending",
        locationCode: 2276,
        languageCode: "de",
        active: true,
      });
      await makeSerpKeyword({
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
});
