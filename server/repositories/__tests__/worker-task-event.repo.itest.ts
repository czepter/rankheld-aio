import { expect, it } from "vitest";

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
});
