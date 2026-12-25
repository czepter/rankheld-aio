import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  providerActualDaily,
  providerCharges,
  providerCostEntries,
} from "#server/db/schema.postgres";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import {
  recordUnconfirmedSpend,
  writeTaskResiliently,
} from "../task-recording";

const entry = (
  charges: {
    projectId: number;
    ownerId: string | null;
    chargedUsd: number;
  }[],
  overrides: Partial<Parameters<typeof writeTaskResiliently>[0]> = {},
) => ({
  provider: "dataforseo" as const,
  // Not a feature this module knows: any key must work.
  feature: "some_future_feature",
  endpoint: "/v3/some/task_post",
  units: 1,
  costUsd: 0.01,
  externalTaskId: "task-1",
  userId: null,
  actorReason: "test",
  charges,
  ...overrides,
});

describeIntegration("task recording", () => {
  it("writes an entry for any feature key and reports what it recorded", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });

      const result = await writeTaskResiliently(
        entry([{ projectId: project.id, ownerId: null, chargedUsd: 0.02 }]),
      );

      expect(result).toMatchObject({
        status: "recorded",
        actualUsd: 0.01,
        chargedUsd: 0.02,
      });
      const entries = await db.select().from(providerCostEntries);
      expect(entries[0]).toMatchObject({ feature: "some_future_feature" });
    });
  });

  it("records the instance cost and skips the charge when the project is gone", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const settled: number[] = [];

      const result = await writeTaskResiliently(
        entry([
          { projectId: project.id, ownerId: null, chargedUsd: 0.02 },
          { projectId: project.id + 5_000, ownerId: null, chargedUsd: 0.02 },
        ]),
        async (recorded) => {
          settled.push(recorded.chargedUsd);
        },
      );

      expect(result.status).toBe("recorded");
      expect(await db.select().from(providerCostEntries)).toHaveLength(1);
      const charges = await db.select().from(providerCharges);
      expect(charges.map((charge) => charge.projectId)).toEqual([project.id]);
      expect(settled).toEqual([0.02]);
      const actual = await db.select().from(providerActualDaily);
      expect(actual.reduce((sum, row) => sum + row.costUsd, 0)).toBeCloseTo(
        0.01,
        8,
      );
    });
  });

  it("books the cost without charges when every project is gone", async () => {
    await withCleanDb(async () => {
      const result = await writeTaskResiliently(
        entry([{ projectId: 99_999, ownerId: null, chargedUsd: 0.02 }]),
      );

      expect(result).toMatchObject({ status: "recorded", chargedUsd: 0 });
      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.scope).toBe("system");
    });
  });

  it("says `failed` when the entry cannot be written at all, so the caller keeps its reservation", async () => {
    await withCleanDb(async () => {
      // Overflows numeric(14,8) however the charges are cut.
      const result = await writeTaskResiliently(entry([], { costUsd: 1e12 }));
      expect(result).toEqual({ status: "failed" });
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
    });
  });

  it("reports a task that was recorded before as a duplicate and settles nothing", async () => {
    await withCleanDb(async () => {
      await writeTaskResiliently(entry([]));
      const settled: number[] = [];
      const again = await writeTaskResiliently(entry([]), async () => {
        settled.push(1);
      });
      expect(again).toEqual({ status: "duplicate" });
      expect(settled).toEqual([]);
    });
  });

  it("marks possibly billed spend and settles with it", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const settled: number[] = [];

      const result = await recordUnconfirmedSpend(
        {
          provider: "dataforseo",
          feature: "some_future_feature",
          endpoint: "/v3/some/task_post",
          units: 1,
          estimatedUsd: 0.05,
          userId: owner.id,
          actorReason: null,
          charges: [{ projectId: project.id, ownerId: null, chargedUsd: 0.05 }],
        },
        async (recorded) => {
          settled.push(recorded.actualUsd);
        },
      );

      expect(result).toEqual({ complete: true });
      expect(settled).toEqual([0.05]);
      const [row] = await db.select().from(providerCostEntries);
      expect(row?.endpoint).toBe("/v3/some/task_post#unconfirmed");
      expect(row?.externalTaskId).toBeNull();
    });
  });
});
