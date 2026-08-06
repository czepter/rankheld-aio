import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/serp-ranking.repo";
import { makeSerpKeyword, makeSerpRanking } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const ITEMS = [
  {
    rank: 1,
    url: "https://mine.example/a",
    domain: "mine.example",
    title: "A",
  },
];

describeIntegration("serp-ranking.repo", () => {
  it("listBySerpKeywordIds excludes another technical unit's rankings", async () => {
    await withCleanDb(async () => {
      const mine = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });
      const other = await makeSerpKeyword({
        keyword: "boots",
        normalizedKeyword: "boots",
      });
      await makeSerpRanking({
        serpKeywordId: mine.id,
        date: "2026-07-10",
        items: ITEMS,
      });
      await makeSerpRanking({
        serpKeywordId: other.id,
        date: "2026-07-10",
        items: ITEMS,
      });

      const rows = await repo.listBySerpKeywordIds([mine.id], "2026-01-01");

      expect(rows.map((r) => r.serpKeywordId)).toEqual([mine.id]);
    });
  });

  it("listBySerpKeywordIds returns [] without querying when serpKeywordIds is empty", async () => {
    await withCleanDb(async () => {
      const selectSpy = vi.spyOn(db, "select");

      const rows = await repo.listBySerpKeywordIds([], "2026-01-01");

      expect(rows).toEqual([]);
      expect(selectSpy).not.toHaveBeenCalled();
      selectSpy.mockRestore();
    });
  });

  it("listBySerpKeywordIds excludes a row just outside sinceDate and includes one just inside, at both edges", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-05-01",
        items: ITEMS,
      }); // just inside (== sinceDate)
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-04-30",
        items: ITEMS,
      }); // just outside (one day before)

      const rows = await repo.listBySerpKeywordIds([unit.id], "2026-05-01");

      expect(rows.map((r) => r.date)).toEqual(["2026-05-01"]);
    });
  });

  it("recentRankingsLowerBound returns an ISO date 90 days before today", async () => {
    await withCleanDb(async () => {
      const bound = repo.recentRankingsLowerBound();
      const expected = new Date();
      expected.setUTCDate(expected.getUTCDate() - 90);
      expect(bound).toBe(expected.toISOString().slice(0, 10));
    });
  });

  it("listBySerpKeywordIdSinceDate excludes rows before the since bound", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-07-10",
        items: ITEMS,
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-06-01",
        items: ITEMS,
      });

      const rows = await repo.listBySerpKeywordIdSinceDate(
        unit.id,
        "2026-07-01",
      );

      expect(rows.map((r) => r.date)).toEqual(["2026-07-10"]);
    });
  });

  it("listDateItemsBySerpKeywordIdsSinceDate excludes rows before the since bound", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "shoes",
        normalizedKeyword: "shoes",
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-07-10",
        items: ITEMS,
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-06-01",
        items: ITEMS,
      });

      const rows = await repo.listDateItemsBySerpKeywordIdsSinceDate(
        [unit.id],
        "2026-07-01",
      );

      expect(rows.map((r) => r.date)).toEqual(["2026-07-10"]);
    });
  });
});
