import { sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import * as repo from "#server/repositories/worker-task-event.repo";
import { makeWorkerTaskEvent } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

/**
 * `listPaged` previously ordered only by `createdAt desc`. Rows sharing the
 * exact same timestamp (common for bulk-inserted events) have no
 * deterministic order under Postgres without a tiebreaker, so offset
 * pagination could skip or duplicate a row across pages. `id desc` was
 * added as a secondary sort key; this test seeds several rows with an
 * IDENTICAL `createdAt` and proves the full page-1-then-page-2 walk visits
 * every row exactly once, in strict `id desc` order among the ties.
 */
describeIntegration("worker-task-event.repo", () => {
  it("listPaged breaks createdAt ties with id desc so paging visits every row exactly once", async () => {
    await withCleanDb(async () => {
      const sameInstant = new Date("2026-07-01T00:00:00.000Z");
      const created = [];
      for (let i = 0; i < 5; i += 1) {
        created.push(
          await makeWorkerTaskEvent({
            taskName: `tied-task-${i}`,
            createdAt: sameInstant,
          }),
        );
      }
      const expectedIdsDesc = created
        .map((row) => row.id)
        .sort((a, b) => b - a);

      const page1 = await repo.listPaged({}, 1, 3);
      const page2 = await repo.listPaged({}, 2, 3);

      expect(page1.map((r) => r.id)).toEqual(expectedIdsDesc.slice(0, 3));
      expect(page2.map((r) => r.id)).toEqual(expectedIdsDesc.slice(3, 5));

      const seen = [...page1, ...page2].map((r) => r.id);
      expect(new Set(seen).size).toBe(5); // no duplicate across pages
      expect(seen).toHaveLength(5); // no skipped row
    });
  });

  /**
   * `listBySerpKeywordId` had the same defect and was missed when `listPaged`
   * was fixed: it is also offset-paged and was also ordered by `createdAt`
   * alone. SERP task events for one keyword are written in bursts (enqueue,
   * postback, reconcile) and routinely land on the same timestamp, so the tie
   * is not theoretical. Rows for a second keyword are seeded at the same
   * instant so the test also fails if the JSONB predicate is dropped.
   *
   * The sequential-scan forcing is load-bearing, not paranoia. Migration 0034
   * adds `worker_task_events_serp_keyword_id_idx` on
   * `((summary->>'serpKeywordId')::int), created_at DESC, id DESC`, and an
   * index scan over it returns rows in id-desc order *whether or not the
   * query asks for it* — so with the index in play this assertion passes
   * against the broken `orderBy(createdAt)` too. That was verified, not
   * assumed: the tiebreaker was removed and the test still passed. Disabling
   * the scan types forces the planner onto a seq scan + Sort, which orders by
   * exactly what the query asked for and nothing more — and there the broken
   * version returns 21,23,25,27,29 against an expected 29,27,25,23,21.
   *
   * The GUCs are session-level because the repository runs on `db`, not on a
   * caller-supplied transaction, so `SET LOCAL` would not reach it. The
   * integration project pins DB_POOL_MAX=1 (see server/db/index.ts), so
   * "session" is one connection, and the `finally` resets it.
   */
  it("listBySerpKeywordId breaks createdAt ties with id desc and stays scoped to its keyword", async () => {
    await withCleanDb(async () => {
      const sameInstant = new Date("2026-07-02T00:00:00.000Z");
      const mine = [];
      for (let i = 0; i < 5; i += 1) {
        mine.push(
          await makeWorkerTaskEvent({
            taskName: `serp-task-${i}`,
            createdAt: sameInstant,
            summary: { serpKeywordId: 4242 },
          }),
        );
        await makeWorkerTaskEvent({
          taskName: `other-keyword-task-${i}`,
          createdAt: sameInstant,
          summary: { serpKeywordId: 9999 },
        });
      }
      const expectedIdsDesc = mine.map((row) => row.id).sort((a, b) => b - a);

      let page1, page2;
      try {
        await db.execute(sql`SET enable_indexscan = off`);
        await db.execute(sql`SET enable_indexonlyscan = off`);
        await db.execute(sql`SET enable_bitmapscan = off`);
        page1 = await repo.listBySerpKeywordId(4242, 1, 3);
        page2 = await repo.listBySerpKeywordId(4242, 2, 3);
      } finally {
        await db.execute(sql`RESET enable_indexscan`);
        await db.execute(sql`RESET enable_indexonlyscan`);
        await db.execute(sql`RESET enable_bitmapscan`);
      }

      expect(page1.map((r) => r.id)).toEqual(expectedIdsDesc.slice(0, 3));
      expect(page2.map((r) => r.id)).toEqual(expectedIdsDesc.slice(3, 5));

      const seen = [...page1, ...page2].map((r) => r.id);
      expect(new Set(seen).size).toBe(5); // no duplicate across pages
      expect(seen).toHaveLength(5); // no skipped row
    });
  });

  /**
   * The index is the whole point of migration 0034 — a query plan that falls
   * back to a seq scan on a table that grows with every worker job is the
   * defect, and nothing else in the suite would notice it silently
   * regressing (a dropped index changes no result, only the plan).
   */
  it("serves listBySerpKeywordId's filter from the expression index, not a seq scan", async () => {
    await withCleanDb(async () => {
      await makeWorkerTaskEvent({
        taskName: "serp-task-plan",
        summary: { serpKeywordId: 4242 },
      });

      const plan = await db.execute(
        sql`EXPLAIN SELECT * FROM worker_task_events
            WHERE (summary->>'serpKeywordId')::int = 4242
            ORDER BY created_at DESC, id DESC LIMIT 3 OFFSET 0`,
      );
      const text = plan.map((row) => Object.values(row)[0]).join("\n");

      expect(text).toContain("worker_task_events_serp_keyword_id_idx");
      expect(text).not.toContain("Seq Scan");
    });
  });
});
