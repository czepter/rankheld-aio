import { and, asc, eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { serpOwnPositions } from "#server/db/schema.postgres";
import * as repo from "#server/repositories/serp-own-position.repo";
import { makeSerpKeyword } from "#server/test/factories";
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
});
