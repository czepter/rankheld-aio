import { and, asc, eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { serpOwnPositions } from "#server/db/schema.postgres";
import * as repo from "#server/repositories/serp-own-position.repo";
import { makeSerpKeyword, makeSerpRanking } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const old = (ago: number) =>
  new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

describeIntegration("serp_own_positions in a compressed chunk", () => {
  it("updates a row and inserts a new day in a chunk the policy already compressed", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "k",
        normalizedKeyword: "k",
      });
      const base = { serpKeywordId: unit.id, domain: "shop.de" };
      const d1 = old(60);
      const d2 = old(59);
      await repo.upsertMany([
        {
          ...base,
          date: d1,
          rank: 5,
          url: "https://shop.de/a",
          title: "A",
          duplicateUrls: [],
        },
      ]);

      const compressed = await db.execute(
        sql`select compress_chunk(c, if_not_compressed => true) as c from show_chunks('serp_own_positions') c`,
      );
      expect(compressed.length).toBeGreaterThan(0);

      // The same day again (reprocess/repair) and a new day in the same chunk (backfill).
      await repo.upsertMany([
        {
          ...base,
          date: d1,
          rank: 2,
          url: "https://shop.de/b",
          title: "B",
          duplicateUrls: [],
        },
        {
          ...base,
          date: d2,
          rank: null,
          url: null,
          title: null,
          duplicateUrls: [],
        },
      ]);

      const rows = await db
        .select()
        .from(serpOwnPositions)
        .where(and(eq(serpOwnPositions.serpKeywordId, unit.id)))
        .orderBy(asc(serpOwnPositions.date));
      expect(rows.map((r) => [r.date, r.rank, r.url])).toEqual([
        [d1, 2, "https://shop.de/b"],
        [d2, null, null],
      ]);
    });
  });
  it("returns the right own values from all four readers over a compressed chunk", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "k2",
        normalizedKeyword: "k2",
      });
      const base = { serpKeywordId: unit.id, domain: "shop.de" };
      const [d1, d2, d3, d4] = [old(63), old(62), old(61), old(60)] as [
        string,
        string,
        string,
        string,
      ];
      for (const date of [d1, d2, d3, d4]) {
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date,
          items: [],
          features: ["f"],
        });
      }
      await repo.upsertMany([
        {
          ...base,
          date: d1,
          rank: 5,
          url: "https://shop.de/a",
          title: "A",
          duplicateUrls: [],
        },
        {
          ...base,
          date: d2,
          rank: null,
          url: null,
          title: null,
          duplicateUrls: [],
        },
      ]);
      await db.execute(
        sql`select compress_chunk(c, if_not_compressed => true) from show_chunks('serp_own_positions') c`,
      );
      // Update a day inside the compressed chunk and add another one; d4 stays missing.
      await repo.upsertMany([
        {
          ...base,
          date: d1,
          rank: 2,
          url: "https://shop.de/b",
          title: "B",
          duplicateUrls: ["https://shop.de/b", "https://shop.de/c"],
        },
        {
          ...base,
          date: d3,
          rank: 9,
          url: "https://shop.de/d",
          title: "D",
          duplicateUrls: [],
        },
      ]);

      const own = {
        [d1]: {
          rank: 2,
          url: "https://shop.de/b",
          title: "B",
          duplicateUrls: ["https://shop.de/b", "https://shop.de/c"],
        },
        [d2]: { rank: null, url: null, title: null, duplicateUrls: [] },
        [d3]: {
          rank: 9,
          url: "https://shop.de/d",
          title: "D",
          duplicateUrls: [],
        },
        [d4]: null,
      };
      const ids = [unit.id];

      const summaries = await repo.listSummariesSince(ids, "shop.de", d1);
      expect(summaries.map((r) => [r.date, r.own])).toEqual(
        [d4, d3, d2, d1].map((d) => [d, own[d]]),
      );
      expect(summaries[0]?.features).toEqual(["f"]);

      const range = await repo.listRange(ids, "shop.de", d1, d4);
      expect(range.map((r) => [r.date, r.own])).toEqual(
        [d1, d2, d3, d4].map((d) => [d, own[d]]),
      );

      const withFeatures = await repo.listRangeWithFeatures(
        ids,
        "shop.de",
        d1,
        d4,
      );
      expect(withFeatures.map((r) => [r.date, r.own, r.features])).toEqual(
        [d1, d2, d3, d4].map((d) => [d, own[d], ["f"]]),
      );

      const latest = await repo.listLatestDay(ids, "shop.de", d1, d4);
      expect(latest.measuredOn).toBe(d4);
      expect(latest.rows.map((r) => [r.date, r.own])).toEqual([[d4, null]]);
      const earlier = await repo.listLatestDay(ids, "shop.de", d1, d3);
      expect(earlier.measuredOn).toBe(d3);
      expect(earlier.rows.map((r) => r.own)).toEqual([own[d3]]);
    });
  });
});
