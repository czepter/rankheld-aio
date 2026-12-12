import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  providerActualDaily,
  providerCostDaily,
  providerCostEntries,
} from "#server/db/schema.postgres";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const rollupWrites = vi.hoisted(() => ({
  actual: vi.fn(),
  cost: vi.fn(),
}));
vi.mock("#server/repositories/provider-cost.repo", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("#server/repositories/provider-cost.repo")
    >();
  return {
    ...original,
    addActualDaily: (...args: Parameters<typeof original.addActualDaily>) => {
      rollupWrites.actual(...args);
      return original.addActualDaily(...args);
    },
    addCostDaily: (...args: Parameters<typeof original.addCostDaily>) => {
      rollupWrites.cost(...args);
      return original.addCostDaily(...args);
    },
  };
});

const { recordPostedSerpTasks } = await import("../task-ledger");

describeIntegration("a posted batch of SERP tasks", () => {
  it("writes each daily rollup once for the whole batch, with the same sums as task by task", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const a = await makeProject({ userId: owner.id });
      const b = await makeProject({ userId: owner.id });
      const tasks = [];
      for (let n = 0; n < 100; n += 1) {
        const unit = await makeSerpKeyword({
          keyword: `kw-${n}`,
          normalizedKeyword: `kw-${n}`,
        });
        for (const project of [a, b]) {
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit.id,
            keyword: `kw-${n}`,
            normalizedKeyword: `kw-${n}`,
          });
        }
        tasks.push({
          providerTaskId: `task-${n}`,
          costUsd: 0.0018,
          serpKeywordId: unit.id,
          hasOperator: false,
          depthForProject: () => 20,
        });
      }
      rollupWrites.actual.mockClear();
      rollupWrites.cost.mockClear();

      const result = await recordPostedSerpTasks(tasks);

      expect(result.complete).toBe(true);
      expect(await db.select().from(providerCostEntries)).toHaveLength(100);
      // One write per rollup key, not one per task and project.
      expect(rollupWrites.actual).toHaveBeenCalledTimes(1);
      expect(rollupWrites.cost).toHaveBeenCalledTimes(2);

      const [actual] = await db.select().from(providerActualDaily);
      expect(actual!.calls).toBe(100);
      expect(actual!.costUsd).toBeCloseTo(0.18, 8);
      const cost = await db.select().from(providerCostDaily);
      expect(cost).toHaveLength(2);
      for (const row of cost) {
        expect(row.calls).toBe(100);
        expect(row.chargedUsd).toBeGreaterThan(0);
      }
      // Both projects pay the same price for the same units.
      expect(cost[0]!.chargedUsd).toBeCloseTo(cost[1]!.chargedUsd, 8);
    });
  });
});
