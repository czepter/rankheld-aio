import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  providerActualDaily,
  providerCharges,
  providerCostDaily,
  providerCostEntries,
  serpTaskLog,
} from "#server/db/schema.postgres";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { getProviderCosts } from "#server/services/admin/provider-costs";
import { serpTaskUsd } from "~~/shared/utils/serp-cost-estimate";

import {
  adjustPostedSerpTaskCost,
  recordPostedSerpTasks,
  recordPostedVolumeTasks,
  recordUnconfirmedSerpTasks,
} from "../task-ledger";

const DEPTH = 20;

async function track(
  projectId: number,
  serpKeywordId: number,
  keyword: string,
  active = true,
) {
  return makeTrackedKeyword({
    projectId,
    serpKeywordId,
    keyword,
    normalizedKeyword: keyword,
    active,
  });
}

async function twoProjectsOnOneUnit(options: { pausedThird?: boolean } = {}) {
  const owner = await makeUser();
  const a = await makeProject({ userId: owner.id });
  const b = await makeProject({ userId: owner.id });
  const unit = await makeSerpKeyword({
    keyword: "hochzeit",
    normalizedKeyword: "hochzeit",
  });
  await track(a.id, unit.id, "hochzeit");
  await track(b.id, unit.id, "hochzeit");
  let paused: { id: number } | null = null;
  if (options.pausedThird) {
    paused = await makeProject({ userId: owner.id });
    await track(paused.id, unit.id, "hochzeit", false);
  }
  return { a, b, unit, paused };
}

const serpTask = (
  unitId: number,
  id: string,
  costUsd: number | null,
  depth = DEPTH,
) => ({
  providerTaskId: id,
  costUsd,
  serpKeywordId: unitId,
  hasOperator: false,
  depthForProject: () => depth,
});

describeIntegration("task ledger: SERP tasks", () => {
  it("records the actual cost once and charges every active tracker its own price", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();
      const price = serpTaskUsd({ depth: DEPTH, hasOperator: false });

      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);

      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        scope: "project",
        feature: "rank_tracking",
        costUsd: 0.0012,
        externalTaskId: "task-1",
      });
      const charges = await db.select().from(providerCharges);
      expect(charges.map((c) => [c.projectId, c.chargedUsd]).sort()).toEqual(
        [
          [a.id, price],
          [b.id, price],
        ].sort(),
      );
      const [actual] = await db.select().from(providerActualDaily);
      expect(actual).toMatchObject({ costUsd: 0.0012, calls: 1 });
      const daily = await db.select().from(providerCostDaily);
      expect(daily).toHaveLength(2);
      expect(daily.reduce((sum, row) => sum + row.chargedUsd, 0)).toBeCloseTo(
        2 * price,
        8,
      );
    });
  });

  it("shows the margin: charges minus the actual cost", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();
      const price = serpTaskUsd({ depth: DEPTH, hasOperator: false });
      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);

      const report = await getProviderCosts("month");

      expect(report.actualUsd).toBe(0.0012);
      expect(report.chargedUsd).toBeCloseTo(2 * price, 8);
      expect(report.marginUsd).toBeCloseTo(2 * price - 0.0012, 8);
      expect(report.unassignedUsd).toBe(0);
      expect(report.projects).toHaveLength(2);
      expect(report.byFeature[0]).toMatchObject({
        feature: "rank_tracking",
        actualUsd: 0.0012,
      });
    });
  });

  it("does not charge a paused tracker", async () => {
    await withCleanDb(async () => {
      const { a, b, unit, paused } = await twoProjectsOnOneUnit({
        pausedThird: true,
      });

      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);

      const charges = await db.select().from(providerCharges);
      expect(charges.map((c) => c.projectId).sort()).toEqual(
        [a.id, b.id].sort(),
      );
      expect(charges.map((c) => c.projectId)).not.toContain(paused!.id);
    });
  });

  it("charges each project at its own depth", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();

      await recordPostedSerpTasks([
        {
          ...serpTask(unit.id, "task-1", 0.003),
          depthForProject: (projectId) => (projectId === a.id ? 20 : 100),
        },
      ]);

      const charges = await db.select().from(providerCharges);
      const byProject = new Map(
        charges.map((c) => [c.projectId, c.chargedUsd]),
      );
      expect(byProject.get(a.id)).toBeCloseTo(
        serpTaskUsd({ depth: 20, hasOperator: false }),
        8,
      );
      expect(byProject.get(b.id)).toBeCloseTo(
        serpTaskUsd({ depth: 100, hasOperator: false }),
        8,
      );
      expect(byProject.get(b.id)!).toBeGreaterThan(byProject.get(a.id)!);
    });
  });

  it("charges a keyword with an operator the operator price", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();

      await recordPostedSerpTasks([
        { ...serpTask(unit.id, "task-op", 0.01), hasOperator: true },
      ]);

      const [charge] = await db.select().from(providerCharges);
      expect(charge?.chargedUsd).toBe(
        serpTaskUsd({ depth: DEPTH, hasOperator: true }),
      );
    });
  });

  it("is a no-op when the same task is recorded again", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();

      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);
      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);

      expect(await db.select().from(providerCostEntries)).toHaveLength(1);
      expect(await db.select().from(providerCharges)).toHaveLength(2);
      const [actual] = await db.select().from(providerActualDaily);
      expect(actual).toMatchObject({ costUsd: 0.0012, calls: 1 });
    });
  });

  it("records a unit without trackers as a system entry without a charge", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "orphan",
        normalizedKeyword: "orphan",
      });

      await recordPostedSerpTasks([serpTask(unit.id, "task-orphan", 0.0007)]);

      const [entry] = await db.select().from(providerCostEntries);
      expect(entry?.scope).toBe("system");
      expect(await db.select().from(providerCharges)).toHaveLength(0);
      const report = await getProviderCosts("month");
      expect(report.unassignedUsd).toBe(0.0007);
      expect(report.chargedUsd).toBe(0);
    });
  });

  it("records 0 for a post answer without a cost, and still charges", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();

      await recordPostedSerpTasks([serpTask(unit.id, "task-nocost", null)]);

      const [entry] = await db.select().from(providerCostEntries);
      expect(entry?.costUsd).toBe(0);
      expect(await db.select().from(providerCharges)).toHaveLength(2);
    });
  });

  it("never throws into the job when the ledger write fails", async () => {
    await withCleanDb(async () => {
      // Unknown unit id: no trackers, entry is written as system; force a
      // failure with a cost that overflows numeric(14,8).
      const unit = await makeSerpKeyword({
        keyword: "boom",
        normalizedKeyword: "boom",
      });
      await expect(
        recordPostedSerpTasks([serpTask(unit.id, "task-boom", 1e12)]),
      ).resolves.toEqual({ complete: false });
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
    });
  });

  it("keeps the other tasks of a batch when one cannot be written, and says it is incomplete", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();
      const other = await makeSerpKeyword({
        keyword: "other",
        normalizedKeyword: "other",
      });

      const result = await recordPostedSerpTasks([
        serpTask(unit.id, "task-ok-1", 0.0012),
        serpTask(other.id, "task-boom", 1e12),
        serpTask(unit.id, "task-ok-2", 0.0012),
      ]);

      expect(result).toEqual({ complete: false });
      const entries = await db.select().from(providerCostEntries);
      expect(entries.map((entry) => entry.externalTaskId).sort()).toEqual([
        "task-ok-1",
        "task-ok-2",
      ]);
    });
  });

  it("records the provider cost of a batch that names a project deleted while it was posted", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();
      const price = serpTaskUsd({ depth: DEPTH, hasOperator: false });
      const other = await makeSerpKeyword({
        keyword: "other",
        normalizedKeyword: "other",
      });
      const deletedId = b.id + 10_000;
      const payer = (projectId: number) => ({ projectId, ownerId: "owner-1" });
      const recordedBy: number[] = [];

      const result = await recordPostedSerpTasks(
        [
          serpTask(unit.id, "task-1", 0.0012),
          serpTask(other.id, "task-2", 0.0012),
        ],
        new Map([
          [unit.id, [payer(a.id), payer(deletedId)]],
          [other.id, [payer(deletedId)]],
        ]),
        async ({ chargedByProject, actualUsd }) => {
          recordedBy.push(...chargedByProject.keys());
          expect(actualUsd).toBeCloseTo(0.0024, 8);
        },
      );

      expect(result).toEqual({ complete: true });
      // Both tasks reached the ledger, with their actual cost.
      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(2);
      const actualRows = await db.select().from(providerActualDaily);
      expect(actualRows.reduce((sum, row) => sum + row.costUsd, 0)).toBeCloseTo(
        0.0024,
        8,
      );
      // The live project is charged; the deleted one is skipped.
      const charges = await db.select().from(providerCharges);
      expect(
        charges.map((charge) => [charge.projectId, charge.chargedUsd]),
      ).toEqual([[a.id, price]]);
      expect(recordedBy).toEqual([a.id]);
    });
  });

  it("writes entries without a task id for a batch that may have been billed", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();
      const price = serpTaskUsd({ depth: DEPTH, hasOperator: false });

      const result = await recordUnconfirmedSerpTasks([
        { ...serpTask(unit.id, "ignored", null), depth: DEPTH },
      ]);

      expect(result).toEqual({ complete: true });
      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        externalTaskId: null,
        endpoint: expect.stringMatching(/#unconfirmed$/),
      });
      expect(entries[0]?.costUsd).toBeCloseTo(price, 8);
      const charges = await db.select().from(providerCharges);
      expect(charges.map((charge) => charge.projectId).sort()).toEqual(
        [a.id, b.id].sort(),
      );
    });
  });
});

describeIntegration("task ledger: cost adjustments", () => {
  it("adds an adjustment entry when the result reports another cost, and moves only the actual rollup", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();
      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);
      const chargedBefore = (await db.select().from(providerCostDaily)).map(
        (row) => row.chargedUsd,
      );

      await adjustPostedSerpTaskCost("task-1", 0.0018);

      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(2);
      const adjustment = entries.find((e) => e.adjustsEntryId !== null);
      expect(adjustment).toMatchObject({ costUsd: 0.0006, units: 0 });
      const [actual] = await db.select().from(providerActualDaily);
      expect(actual?.costUsd).toBeCloseTo(0.0018, 8);
      expect(actual?.calls).toBe(1);
      expect(
        (await db.select().from(providerCostDaily)).map((r) => r.chargedUsd),
      ).toEqual(chargedBefore);
    });
  });

  it("is idempotent: importing the same result twice adds nothing", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();
      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);

      await adjustPostedSerpTaskCost("task-1", 0.0018);
      await adjustPostedSerpTaskCost("task-1", 0.0018);

      expect(await db.select().from(providerCostEntries)).toHaveLength(2);
    });
  });

  it("does not erase a recorded cost when the result reports 0", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();
      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);

      await adjustPostedSerpTaskCost("task-1", 0);

      expect(await db.select().from(providerCostEntries)).toHaveLength(1);
      const [actual] = await db.select().from(providerActualDaily);
      expect(actual?.costUsd).toBeCloseTo(0.0012, 8);
    });
  });

  it("adds nothing when the cost is the same, null, or the task has no entry", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();
      await recordPostedSerpTasks([serpTask(unit.id, "task-1", 0.0012)]);

      await adjustPostedSerpTaskCost("task-1", 0.0012);
      await adjustPostedSerpTaskCost("task-1", null);
      await adjustPostedSerpTaskCost("task-unknown", 0.5);

      expect(await db.select().from(providerCostEntries)).toHaveLength(1);
    });
  });
});

describeIntegration("task ledger: volume tasks", () => {
  async function volumeSetup() {
    const owner = await makeUser();
    const a = await makeProject({ userId: owner.id });
    const b = await makeProject({ userId: owner.id });
    const units = [];
    for (const keyword of ["eins", "zwei", "drei"]) {
      units.push(
        await makeSerpKeyword({ keyword, normalizedKeyword: keyword }),
      );
    }
    return { a, b, units };
  }

  const task = (keywords: string[], costUsd: number | null = 0.06) => ({
    providerTaskId: "vol-1",
    costUsd,
    locationCode: 2276,
    languageCode: "de",
    keywords,
  });

  it("splits the cost evenly per keyword and charges the tracker its part", async () => {
    await withCleanDb(async () => {
      const { a, units } = await volumeSetup();
      for (const [index, keyword] of ["eins", "zwei", "drei"].entries()) {
        await track(a.id, units[index]!.id, keyword);
      }

      await recordPostedVolumeTasks([task(["eins", "zwei", "drei"])]);

      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        feature: "search_volume",
        costUsd: 0.06,
        units: 3,
      });
      const [charge] = await db.select().from(providerCharges);
      expect(charge).toMatchObject({ projectId: a.id, chargedUsd: 0.06 });
    });
  });

  it("charges a keyword tracked by two projects its full part to each", async () => {
    await withCleanDb(async () => {
      const { a, b, units } = await volumeSetup();
      await track(a.id, units[0]!.id, "eins");
      await track(b.id, units[0]!.id, "eins");
      await track(a.id, units[1]!.id, "zwei");
      await track(a.id, units[2]!.id, "drei");

      await recordPostedVolumeTasks([task(["eins", "zwei", "drei"])]);

      const charges = await db.select().from(providerCharges);
      const byProject = new Map(
        charges.map((c) => [c.projectId, c.chargedUsd]),
      );
      // 0.06 over 3 keywords: 0.02 each. A tracks three, B tracks one.
      expect(byProject.get(a.id)).toBeCloseTo(0.06, 8);
      expect(byProject.get(b.id)).toBeCloseTo(0.02, 8);
      const report = await getProviderCosts("month");
      expect(report.actualUsd).toBe(0.06);
      expect(report.chargedUsd).toBeCloseTo(0.08, 8);
      expect(report.marginUsd).toBeCloseTo(0.02, 8);
    });
  });

  it("books the parts nobody tracks as a separate system entry", async () => {
    await withCleanDb(async () => {
      const { a, units } = await volumeSetup();
      await track(a.id, units[0]!.id, "eins");

      await recordPostedVolumeTasks([task(["eins", "zwei", "drei"])]);

      const entries = await db
        .select()
        .from(providerCostEntries)
        .orderBy(providerCostEntries.id);
      expect(entries).toHaveLength(2);
      expect(entries[0]).toMatchObject({
        scope: "project",
        costUsd: 0.02,
        units: 1,
        externalTaskId: "vol-1",
      });
      expect(entries[1]).toMatchObject({
        scope: "system",
        costUsd: 0.04,
        units: 2,
        externalTaskId: "vol-1:unassigned",
      });
      const report = await getProviderCosts("month");
      expect(report.actualUsd).toBe(0.06);
      expect(report.unassignedUsd).toBe(0.04);
    });
  });

  it("is a no-op when the same task is recorded again", async () => {
    await withCleanDb(async () => {
      const { a, units } = await volumeSetup();
      await track(a.id, units[0]!.id, "eins");

      await recordPostedVolumeTasks([task(["eins", "zwei"])]);
      await recordPostedVolumeTasks([task(["eins", "zwei"])]);

      expect(await db.select().from(providerCostEntries)).toHaveLength(2);
      expect(await db.select().from(providerCharges)).toHaveLength(1);
    });
  });
});

describeIntegration("serp_task_log cost", () => {
  async function loggedTask(costUsd: number | null) {
    const unit = await makeSerpKeyword({
      keyword: "log",
      normalizedKeyword: "log",
    });
    await serpTaskLogRepo.insertLogRowsIgnoringDuplicates([
      { serpKeywordId: unit.id, providerTaskId: "t-log", costUsd },
    ]);
    return unit;
  }

  const readCost = async () =>
    (
      await db
        .select({ costUsd: serpTaskLog.costUsd })
        .from(serpTaskLog)
        .where(eq(serpTaskLog.providerTaskId, "t-log"))
    )[0]?.costUsd;

  it("stores the cost of the post answer", async () => {
    await withCleanDb(async () => {
      await loggedTask(0.0012);
      expect(await readCost()).toBe(0.0012);
    });
  });

  it("takes the retrieved cost when there is one", async () => {
    await withCleanDb(async () => {
      await loggedTask(0.0012);
      await serpTaskLogRepo.markRetrieved("t-log", db, 0.0018);
      expect(await readCost()).toBe(0.0018);
    });
  });

  it("does not overwrite the cost with a retrieved result that has none", async () => {
    await withCleanDb(async () => {
      await loggedTask(0.0012);
      await serpTaskLogRepo.markRetrieved("t-log", db, null);
      expect(await readCost()).toBe(0.0012);
    });
  });
});
