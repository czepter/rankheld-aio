import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  providerCharges,
  providerCostEntries,
  spendReservations,
  spendSkips,
  user,
} from "#server/db/schema.postgres";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { setProjectSpendLimit } from "#server/services/spend/project-spend";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { processSerpVolumeEnqueue } from "#server/workers/processors/serp-volume-enqueue";
import { VOLUME_TASK_USD } from "~~/shared/utils/serp-cost-prices";

import type {
  VolumeFetchInput,
  VolumeTaskPost,
} from "#server/workers/lib/serp/provider";

const ADMIN_ID = "admin-1";
async function ensureAdmin() {
  await db
    .insert(user)
    .values({
      id: ADMIN_ID,
      name: "Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
}

/** One untracked-or-tracked keyword unit pending volume. */
async function pending(keyword: string, projectId?: number) {
  const unit = await makeSerpKeyword({ keyword, normalizedKeyword: keyword });
  if (projectId !== undefined) {
    await makeTrackedKeyword({
      projectId,
      serpKeywordId: unit.id,
      keyword,
      normalizedKeyword: keyword,
    });
  }
  return {
    normalizedKeyword: keyword,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
  };
}

function provider(costUsd: number | null = VOLUME_TASK_USD) {
  const calls: VolumeFetchInput[][] = [];
  return {
    calls,
    enqueueVolume: async (inputs: VolumeFetchInput[]) => {
      calls.push(inputs);
      const groups = new Map<string, VolumeFetchInput[]>();
      for (const input of inputs) {
        const key = `${input.locationCode}:${input.languageCode}`;
        groups.set(key, [...(groups.get(key) ?? []), input]);
      }
      return [...groups.values()].map((group, index): VolumeTaskPost => ({
        providerTaskId: `vol-${calls.length}-${index}`,
        costUsd,
        locationCode: group[0]!.locationCode,
        languageCode: group[0]!.languageCode,
        keywords: group.map((input) => input.keyword),
      }));
    },
  };
}

describeIntegration("search volume under the spend limits", () => {
  it("holds the group back when an instance limit would be passed, and records the skip", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      await updateInstanceSettings(ADMIN_ID, {
        "spend.instanceDailyUsd": 0.05,
      });
      const unit = await pending("hochzeit");
      const fake = provider();

      const result = await processSerpVolumeEnqueue(
        { data: {} },
        { selectPendingVolumeUnits: async () => [unit], provider: fake },
      );

      expect(result).toEqual({ enqueued: 0, unconfirmed: 0, deferred: 0 });
      expect(fake.calls).toHaveLength(0);
      const skips = await db.select().from(spendSkips);
      expect(skips).toHaveLength(1);
      expect(skips[0]).toMatchObject({
        feature: "search_volume",
        scope: "instance_day",
        projectId: null,
      });
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
    });
  });

  it("reserves, posts and settles a group that fits, charging the tracker", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      await updateInstanceSettings(ADMIN_ID, { "spend.instanceDailyUsd": 1 });
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const unit = await pending("hochzeit", project.id);
      const fake = provider();

      const result = await processSerpVolumeEnqueue(
        { data: {} },
        { selectPendingVolumeUnits: async () => [unit], provider: fake },
      );

      expect(result).toEqual({ enqueued: 1, unconfirmed: 0, deferred: 0 });
      const reservations = await db.select().from(spendReservations);
      expect(reservations.length).toBeGreaterThan(0);
      expect(reservations.every((r) => r.state === "settled")).toBe(true);
      const charges = await db.select().from(providerCharges);
      expect(charges.map((charge) => charge.projectId)).toEqual([project.id]);
    });
  });

  it("does not charge a project that is over its limit, but still posts for the instance", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await setProjectSpendLimit(ADMIN_ID, project.cuid, 0.01);
      const unit = await pending("hochzeit", project.id);
      const other = await pending("untracked");
      const fake = provider();

      await processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => [
            unit,
            { ...other, locationCode: 2840, languageCode: "en" },
          ],
          provider: fake,
        },
      );

      // The untracked group is posted; the tracked one is refused by the project limit.
      expect(fake.calls[0]).toHaveLength(1);
      expect(fake.calls[0]![0]!.keyword).toBe("untracked");
      expect(await db.select().from(providerCharges)).toHaveLength(0);
      const skips = await db.select().from(spendSkips);
      expect(skips[0]).toMatchObject({
        projectId: project.id,
        feature: "search_volume",
        scope: "project_month",
      });
    });
  });

  it("keeps the reservation open when the ledger could not record the post", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      await updateInstanceSettings(ADMIN_ID, { "spend.instanceDailyUsd": 1 });
      const unit = await pending("hochzeit");
      // A cost that overflows the ledger column however it is written.
      const fake = provider(1e12);

      await processSerpVolumeEnqueue(
        { data: {} },
        { selectPendingVolumeUnits: async () => [unit], provider: fake },
      );

      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      const reservations = await db.select().from(spendReservations);
      expect(reservations).toHaveLength(1);
      // Not released: the money was spent, it only expires on its own.
      expect(reservations[0]?.state).toBe("open");
    });
  });
});
