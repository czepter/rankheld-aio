import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/serp-ranking.repo";
import { makeSerpKeyword, makeSerpRanking } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const ITEMS = [{ rank: 1, url: "https://mine.example/a", domain: "mine.example", title: "A" }];

describeIntegration("serp-ranking.repo", () => {
  it("listBySerpKeywordIds excludes another technical unit's rankings", async () => {
    await withCleanDb(async () => {
      const mine = await makeSerpKeyword({ keyword: "shoes", normalizedKeyword: "shoes" });
      const other = await makeSerpKeyword({ keyword: "boots", normalizedKeyword: "boots" });
      await makeSerpRanking({ serpKeywordId: mine.id, date: "2026-07-10", items: ITEMS });
      await makeSerpRanking({ serpKeywordId: other.id, date: "2026-07-10", items: ITEMS });

      const rows = await repo.listBySerpKeywordIds([mine.id]);

      expect(rows.map((r) => r.serpKeywordId)).toEqual([mine.id]);
    });
  });

  it("listBySerpKeywordIds returns [] without querying when serpKeywordIds is empty", async () => {
    await withCleanDb(async () => {
      const selectSpy = vi.spyOn(db, "select");

      const rows = await repo.listBySerpKeywordIds([]);

      expect(rows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });

  it("listBySerpKeywordIdSinceDate excludes rows before the since bound", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({ keyword: "shoes", normalizedKeyword: "shoes" });
      await makeSerpRanking({ serpKeywordId: unit.id, date: "2026-07-10", items: ITEMS });
      await makeSerpRanking({ serpKeywordId: unit.id, date: "2026-06-01", items: ITEMS });

      const rows = await repo.listBySerpKeywordIdSinceDate(unit.id, "2026-07-01");

      expect(rows.map((r) => r.date)).toEqual(["2026-07-10"]);
    });
  });

  it("listDateItemsBySerpKeywordIdsSinceDate excludes rows before the since bound", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({ keyword: "shoes", normalizedKeyword: "shoes" });
      await makeSerpRanking({ serpKeywordId: unit.id, date: "2026-07-10", items: ITEMS });
      await makeSerpRanking({ serpKeywordId: unit.id, date: "2026-06-01", items: ITEMS });

      const rows = await repo.listDateItemsBySerpKeywordIdsSinceDate([unit.id], "2026-07-01");

      expect(rows.map((r) => r.date)).toEqual(["2026-07-10"]);
    });
  });
});
