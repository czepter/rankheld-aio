import { beforeAll, expect, it, vi } from "vitest";

import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type {
  AccountCostOverview,
  AccountTrackingSettings,
} from "~~/shared/utils/account-tracking";

installNitroGlobals();

const { getProjectSpend, setProjectSpendLimit } =
  await import("#server/services/spend/project-spend");

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("/api/account/tracking", () => {
  let get: typeof import("#server/api/account/tracking.get").default;
  let patch: typeof import("#server/api/account/tracking.patch").default;
  let costs: typeof import("#server/api/account/tracking-costs.get").default;

  beforeAll(async () => {
    get = (await import("#server/api/account/tracking.get")).default;
    patch = (await import("#server/api/account/tracking.patch")).default;
    costs = (await import("#server/api/account/tracking-costs.get")).default;
  });

  async function track(
    projectId: number,
    keyword: string,
    opts: { active?: boolean; fetchFrequency?: string } = {},
  ) {
    const unit = await makeSerpKeyword({
      keyword,
      normalizedKeyword: keyword,
    });
    await makeTrackedKeyword({
      projectId,
      serpKeywordId: unit.id,
      keyword,
      normalizedKeyword: keyword,
      ...opts,
    });
  }

  it("answers 401 without a session on all three routes", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      await expect(callEndpoint(get)).rejects.toMatchObject({
        statusCode: 401,
      });
      await expect(
        callEndpoint(patch, { method: "PATCH", body: {} }),
      ).rejects.toMatchObject({ statusCode: 401 });
      await expect(callEndpoint(costs)).rejects.toMatchObject({
        statusCode: 401,
      });
    });
  });

  it("returns empty settings for a user who never set anything", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "at-empty" });
      await mockSession(user.id);

      expect(await callEndpoint<AccountTrackingSettings>(get)).toEqual({
        monthlyBudgetUsd: null,
        defaults: {
          locationCode: null,
          languageCode: null,
          device: null,
          fetchFrequency: null,
        },
      });
    });
  });

  it("round-trips a patch, merges partial defaults and clears with null", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "at-roundtrip" });
      await mockSession(user.id);

      const first = await callEndpoint<AccountTrackingSettings>(patch, {
        method: "PATCH",
        body: {
          monthlyBudgetUsd: 12.345,
          defaults: {
            locationCode: 2840,
            languageCode: "en",
            device: "mobile",
          },
        },
      });
      expect(first).toEqual({
        monthlyBudgetUsd: 12.35,
        defaults: {
          locationCode: 2840,
          languageCode: "en",
          device: "mobile",
          fetchFrequency: null,
        },
      });

      // Only the named default changes; the budget is untouched.
      const second = await callEndpoint<AccountTrackingSettings>(patch, {
        method: "PATCH",
        body: { defaults: { fetchFrequency: "low", device: null } },
      });
      expect(second.monthlyBudgetUsd).toBe(12.35);
      expect(second.defaults).toEqual({
        locationCode: 2840,
        languageCode: "en",
        device: null,
        fetchFrequency: "low",
      });
      expect(await callEndpoint<AccountTrackingSettings>(get)).toEqual(second);

      const cleared = await callEndpoint<AccountTrackingSettings>(patch, {
        method: "PATCH",
        body: { monthlyBudgetUsd: null },
      });
      expect(cleared.monthlyBudgetUsd).toBeNull();
    });
  });

  it("keeps settings per user", async () => {
    await withCleanDb(async () => {
      const a = await makeUser({ id: "at-user-a" });
      const b = await makeUser({ id: "at-user-b" });
      await mockSession(a.id);
      await callEndpoint(patch, {
        method: "PATCH",
        body: { monthlyBudgetUsd: 5 },
      });

      await mockSession(b.id);
      expect(
        (await callEndpoint<AccountTrackingSettings>(get)).monthlyBudgetUsd,
      ).toBeNull();
    });
  });

  it.each([
    { monthlyBudgetUsd: -1 },
    { monthlyBudgetUsd: "5" },
    { monthlyBudgetUsd: 1e12 },
    { defaults: { locationCode: "2840" } },
    { defaults: { device: "tablet" } },
    { defaults: { fetchFrequency: "daily" } },
    { defaults: { unknown: 1 } },
    { unknown: 1 },
  ])("answers 400 for %j and stores nothing", async (body) => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "at-invalid" });
      await mockSession(user.id);

      await expect(
        callEndpoint(patch, { method: "PATCH", body }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(
        (await callEndpoint<AccountTrackingSettings>(get)).monthlyBudgetUsd,
      ).toBeNull();
    });
  });

  it("sums the user's projects, sorts by cost and leaves out other users' projects", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "at-costs-owner" });
      const stranger = await makeUser({ id: "at-costs-stranger" });
      const small = await makeProject({
        userId: owner.id,
        cuid: "at-small",
        name: "Small",
      });
      const big = await makeProject({
        userId: owner.id,
        cuid: "at-big",
        name: "Big",
        rootUrl: "https://www.big.example/",
      });
      await makeProject({
        userId: owner.id,
        cuid: "at-empty-p",
        name: "Empty",
      });
      const foreign = await makeProject({
        userId: stranger.id,
        cuid: "at-foreign",
      });

      await track(small.id, "one");
      for (let i = 0; i < 5; i += 1) await track(big.id, `big ${i}`);
      await track(big.id, "paused", { active: false });
      await track(foreign.id, "not mine", { fetchFrequency: "high" });

      await mockSession(owner.id);
      await callEndpoint(patch, {
        method: "PATCH",
        body: { monthlyBudgetUsd: 100 },
      });
      const overview = await callEndpoint<AccountCostOverview>(costs);

      expect(overview.projects.map((p) => p.cuid)).toEqual([
        "at-big",
        "at-small",
        "at-empty-p",
      ]);
      expect(overview.projects[0]).toMatchObject({
        name: "Big",
        domain: "big.example",
        keywords: 5,
      });
      expect(overview.keywords).toBe(6);
      expect(overview.budgetUsd).toBe(100);
      expect(overview.overBudget).toBe(false);
      expect(overview.pricesAsOf).toEqual(expect.any(String));

      const sum = overview.projects.reduce(
        (acc, p) => acc + p.total.typicalUsd,
        0,
      );
      expect(overview.total.typicalUsd).toBeCloseTo(sum, 6);
      expect(overview.projects[0]!.total).toEqual(
        overview.projects[0]!.forecast.total,
      );
      expect(overview.projects[2]!.total.typicalUsd).toBe(0);
    });
  });

  it("reports each project's running month against its limit", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      await mockSession(user.id);
      const project = await makeProject({
        userId: user.id,
        rootUrl: "https://month.example",
      });
      await track(project.id, "a", { fetchFrequency: "low" });
      await setProjectSpendLimit(user.id, project.cuid, 1);
      await spendReservationRepo.insert({
        projectId: project.id,
        userId: user.id,
        feature: "rank_tracking",
        class: "adhoc",
        reservedUsd: 1,
        reservedActualUsd: 0.5,
        expiresAt: new Date(Date.now() + 60_000),
      });

      const overview = await callEndpoint<AccountCostOverview>(costs);
      const owned = await getProjectSpend(user.id, project.cuid);

      expect(overview.amountsVisible).toBe(true);
      expect(overview.projects[0]!.month).toMatchObject({
        spentUsd: owned.monthSpentUsd,
        limitUsd: 1,
        limitSource: "own",
        limitUsedPercent: 100,
        reached: true,
        reachedScope: "project_month",
      });
      expect(overview.projects[0]!.monthlyUnits).toBeGreaterThan(0);
    });
  });

  it("flags overBudget when the typical total passes the limit", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "at-over" });
      const project = await makeProject({ userId: owner.id });
      await track(project.id, "seo");

      await mockSession(owner.id);
      await callEndpoint(patch, {
        method: "PATCH",
        body: { monthlyBudgetUsd: 0 },
      });
      const overview = await callEndpoint<AccountCostOverview>(costs);
      expect(overview.overBudget).toBe(true);
    });
  });
});
