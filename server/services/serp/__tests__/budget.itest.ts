import { expect, it } from "vitest";

import * as projectRepo from "#server/repositories/project.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  getAccountTrackingSettings,
  updateAccountTrackingSettings,
} from "#server/services/account/tracking-settings";
import { ServiceError } from "#server/services/errors";
import { createProject } from "#server/services/projects/create";
import {
  estimateAddKeywords,
  estimateBulkKeywords,
} from "#server/services/serp/cost-estimate";
import { createTrackedKeywords } from "#server/services/serp/keyword-units";
import {
  bulkUpdateTrackedKeywordFetchFrequency,
  bulkUpdateTrackedKeywords,
  updateTrackedKeyword,
} from "#server/services/serp/writes";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

async function track(
  projectId: number,
  keyword: string,
  opts: { active?: boolean; fetchFrequency?: string; cuid?: string } = {},
) {
  const unit = await makeSerpKeyword({ keyword, normalizedKeyword: keyword });
  return makeTrackedKeyword({
    projectId,
    serpKeywordId: unit.id,
    keyword,
    normalizedKeyword: keyword,
    ...opts,
  });
}

async function trackMany(
  projectId: number,
  count: number,
  opts: { active?: boolean; fetchFrequency?: string } = {},
) {
  const cuids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const row = await track(projectId, `kw ${projectId} ${i}`, {
      ...opts,
      cuid: `tk-${projectId}-${i}-${opts.active === false ? "p" : "a"}`,
    });
    cuids.push(row.cuid);
  }
  return cuids;
}

async function expectBudgetError(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ServiceError);
  const serviceError = error as ServiceError;
  expect(serviceError.statusCode).toBe(409);
  expect(serviceError.data).toMatchObject({
    code: "serp_budget_exceeded",
    limitUsd: expect.any(Number),
    forecastBeforeUsd: expect.any(Number),
    forecastAfterUsd: expect.any(Number),
  });
  const data = serviceError.data as {
    limitUsd: number;
    forecastBeforeUsd: number;
    forecastAfterUsd: number;
  };
  expect(data.forecastAfterUsd).toBeGreaterThan(data.limitUsd);
  expect(data.forecastAfterUsd).toBeGreaterThan(data.forecastBeforeUsd);
  return data;
}

async function activeCount(projectId: number) {
  return (await trackedKeywordRepo.listByProject(projectId)).filter(
    (row) => row.active,
  ).length;
}

describeIntegration("SERP monthly budget", () => {
  it("blocks creating keywords that push the account over its limit and writes nothing", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-create" });
      const project = await makeProject({ userId: owner.id });
      await track(project.id, "existing");
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 0.1 });

      const many = Array.from({ length: 200 }, (_, i) => `new ${i}`);
      const data = await expectBudgetError(
        createTrackedKeywords(project.id, many),
      );
      expect(data.limitUsd).toBe(0.1);
      expect(await trackedKeywordRepo.listByProject(project.id)).toHaveLength(
        1,
      );

      // A small addition that still fits goes through.
      const result = await createTrackedKeywords(project.id, ["one more"]);
      expect(result.created).toBe(1);
    });
  });

  it("counts the other projects of the owner, not just the target project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-sum" });
      const a = await makeProject({ userId: owner.id });
      const b = await makeProject({ userId: owner.id });
      await trackMany(a.id, 100);
      // Alone, project B's 30 keywords are cheap; on top of A they are not.
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 1 });

      const keywords = Array.from({ length: 60 }, (_, i) => `b ${i}`);
      await expectBudgetError(createTrackedKeywords(b.id, keywords));
    });
  });

  it("holds other users' spend out of the limit", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-own" });
      const other = await makeUser({ id: "bud-other" });
      const mine = await makeProject({ userId: owner.id });
      const theirs = await makeProject({ userId: other.id });
      await trackMany(theirs.id, 150, { fetchFrequency: "high" });
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 1 });

      const result = await createTrackedKeywords(mine.id, ["fits"]);
      expect(result.created).toBe(1);
    });
  });

  it("blocks reactivating paused keywords over the limit, singly and in bulk", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-react" });
      const project = await makeProject({ userId: owner.id });
      const paused = await trackMany(project.id, 120, { active: false });
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 0.1 });

      await expectBudgetError(
        bulkUpdateTrackedKeywords(project.id, paused, { active: true }),
      );
      expect(await activeCount(project.id)).toBe(0);

      // One keyword fits, so the single path is allowed...
      const one = await updateTrackedKeyword(project.id, paused[0]!, {
        active: true,
      });
      expect(one).toEqual({ ok: true });
      expect(await activeCount(project.id)).toBe(1);

      // ...while the whole batch still is not.
      await expectBudgetError(
        bulkUpdateTrackedKeywords(project.id, paused.slice(1), {
          active: true,
        }),
      );
      expect(await activeCount(project.id)).toBe(1);
    });
  });

  it("blocks raising the fetch frequency, singly and in bulk, and allows lowering", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-freq" });
      const project = await makeProject({ userId: owner.id });
      const cuids = await trackMany(project.id, 100, {
        fetchFrequency: "medium",
      });
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 1 });

      await expectBudgetError(
        bulkUpdateTrackedKeywordFetchFrequency(project.id, cuids, "high"),
      );
      const stillMedium = await trackedKeywordRepo.listByProject(project.id);
      expect(stillMedium.every((row) => row.fetchFrequency === "medium")).toBe(
        true,
      );

      // Raising the whole project to high is blocked, one row alone is not.
      expect(
        await updateTrackedKeyword(project.id, cuids[0]!, {
          fetchFrequency: "high",
        }),
      ).toEqual({ ok: true });

      // Lowering is always fine.
      const lowered = await bulkUpdateTrackedKeywordFetchFrequency(
        project.id,
        cuids,
        "low",
      );
      expect(lowered.updated).toBe(100);
    });
  });

  it("always allows changes that lower or keep the cost, even when already over budget", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-over" });
      const project = await makeProject({ userId: owner.id });
      const cuids = await trackMany(project.id, 40, {
        fetchFrequency: "high",
      });
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 0.1 });

      // Setting a budget below the forecast pauses nothing on its own.
      expect(await activeCount(project.id)).toBe(40);

      // Lowering cadence, pausing, and re-saving the same cadence all pass.
      expect(
        await bulkUpdateTrackedKeywordFetchFrequency(
          project.id,
          cuids,
          "medium",
        ),
      ).toEqual({ updated: 40 });
      expect(
        await updateTrackedKeyword(project.id, cuids[0]!, {
          fetchFrequency: "medium",
        }),
      ).toEqual({ ok: true });
      expect(
        await bulkUpdateTrackedKeywords(project.id, cuids.slice(0, 10), {
          active: false,
        }),
      ).toEqual({ updated: 10 });
      expect(await activeCount(project.id)).toBe(30);

      // But anything that raises is refused while over the limit.
      await expectBudgetError(createTrackedKeywords(project.id, ["more"]));
      await expectBudgetError(
        bulkUpdateTrackedKeywords(project.id, cuids.slice(0, 10), {
          active: true,
        }),
      );
    });
  });

  it("does not check anything without a budget", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-none" });
      const project = await makeProject({ userId: owner.id });
      const paused = await trackMany(project.id, 30, { active: false });

      const keywords = Array.from({ length: 300 }, (_, i) => `free ${i}`);
      expect((await createTrackedKeywords(project.id, keywords)).created).toBe(
        300,
      );
      await bulkUpdateTrackedKeywords(project.id, paused, { active: true });
      await bulkUpdateTrackedKeywordFetchFrequency(project.id, paused, "high");
      expect(await activeCount(project.id)).toBe(330);

      const estimate = await estimateAddKeywords(
        { ...project, userId: owner.id, ...(await tracking(project.id)) },
        { keywords: ["x"] },
      );
      expect(estimate.budget).toBeNull();
    });
  });

  it("clears the block again once the limit is raised or removed", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-lift" });
      const project = await makeProject({ userId: owner.id });
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 0 });
      const keywords = Array.from({ length: 10 }, (_, i) => `k ${i}`);
      await expectBudgetError(createTrackedKeywords(project.id, keywords));

      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: null });
      expect((await createTrackedKeywords(project.id, keywords)).created).toBe(
        10,
      );
    });
  });

  it("reports the budget on the add estimate, consistent with what the write does", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-est-add" });
      const project = await makeProject({ userId: owner.id });
      await track(project.id, "existing");
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 0.1 });
      const row = {
        ...project,
        userId: owner.id,
        ...(await tracking(project.id)),
      };

      const small = await estimateAddKeywords(row, { keywords: ["a"] });
      expect(small.budget).toMatchObject({ limitUsd: 0.1, exceeds: false });

      const many = Array.from({ length: 200 }, (_, i) => `n ${i}`);
      const large = await estimateAddKeywords(row, { keywords: many });
      expect(large.budget?.exceeds).toBe(true);
      expect(large.budget!.forecastAfterUsd).toBeGreaterThan(
        large.budget!.forecastBeforeUsd,
      );

      // Already tracked keywords add nothing, so they cannot exceed.
      const same = await estimateAddKeywords(row, { keywords: ["existing"] });
      expect(same.budget?.exceeds).toBe(false);
      expect(same.budget?.forecastAfterUsd).toBe(
        same.budget?.forecastBeforeUsd,
      );
    });
  });

  it("reports the budget on the bulk estimate for the requested action only", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-est-bulk" });
      const project = await makeProject({ userId: owner.id });
      const paused = await trackMany(project.id, 120, { active: false });
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 0.1 });

      const noAction = await estimateBulkKeywords(project.id, paused);
      expect(noAction.budget).toBeNull();

      const reactivate = await estimateBulkKeywords(project.id, paused, {
        active: true,
      });
      expect(reactivate.budget?.exceeds).toBe(true);

      // Raising the cadence of paused rows alone costs nothing.
      const cadenceOnly = await estimateBulkKeywords(project.id, paused, {
        fetchFrequency: "high",
      });
      expect(cadenceOnly.budget?.exceeds).toBe(false);
    });
  });
});

describeIntegration("SERP budget under concurrency", () => {
  it("lets only one of two concurrent adds through when together they exceed the limit", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-race" });
      const a = await makeProject({ userId: owner.id });
      const b = await makeProject({ userId: owner.id });
      const first = Array.from({ length: 10 }, (_, i) => `race a ${i}`);
      const second = Array.from({ length: 10 }, (_, i) => `race b ${i}`);

      // Room for one batch of ten, not for two (the forecast also carries the
      // monthly search-volume refresh, so ask it rather than add up by hand).
      await updateAccountTrackingSettings(owner.id, {
        monthlyBudgetUsd: 1000,
      });
      const probe = await estimateAddKeywords(
        { ...a, userId: owner.id, ...(await tracking(a.id)) },
        { keywords: first },
      );
      await updateAccountTrackingSettings(owner.id, {
        monthlyBudgetUsd: probe.budget!.forecastAfterUsd * 1.3,
      });

      const results = await Promise.allSettled([
        createTrackedKeywords(a.id, first),
        createTrackedKeywords(b.id, second),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.reason).toBeInstanceOf(ServiceError);
      expect((rejected[0]!.reason as ServiceError).statusCode).toBe(409);
      const total =
        (await trackedKeywordRepo.listByProject(a.id)).length +
        (await trackedKeywordRepo.listByProject(b.id)).length;
      expect(total).toBe(10);
    });
  });

  it("applies two concurrent account settings saves without losing either", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-settings-race" });
      await Promise.all([
        updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 12 }),
        updateAccountTrackingSettings(owner.id, {
          defaults: { device: "mobile" },
        }),
      ]);
      const saved = await getAccountTrackingSettings(owner.id);
      expect(saved.monthlyBudgetUsd).toBe(12);
      expect(saved.defaults.device).toBe("mobile");
    });
  });

  it("does not block a pause combined with a higher cadence on the estimate", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-pause-raise" });
      const project = await makeProject({ userId: owner.id });
      const active = await trackMany(project.id, 120);
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 0.1 });

      const raiseOnly = await estimateBulkKeywords(project.id, active, {
        fetchFrequency: "high",
      });
      expect(raiseOnly.budget?.exceeds).toBe(true);

      const pauseAndRaise = await estimateBulkKeywords(project.id, active, {
        active: false,
        fetchFrequency: "high",
      });
      expect(pauseAndRaise.budget?.exceeds).toBe(false);
    });
  });
});

describeIntegration("account tracking defaults", () => {
  it("copies the account's location and language into new projects", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "def-project" });
      await updateAccountTrackingSettings(owner.id, {
        defaults: { locationCode: 2840, languageCode: "en", device: "mobile" },
      });

      const { project } = await createProject(owner.id, {
        rootUrl: "https://example.com",
      });
      const row = await projectRepo.findByCuidAndUser(project.id, owner.id);
      expect(row?.defaultSerpLocationCode).toBe(2840);
      expect(row?.defaultSerpLanguageCode).toBe("en");
    });
  });

  it("leaves a new project without defaults when the account has none", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "def-project-none" });
      const { project } = await createProject(owner.id, {
        rootUrl: "https://example.com",
      });
      const row = await projectRepo.findByCuidAndUser(project.id, owner.id);
      expect(row?.defaultSerpLocationCode).toBeNull();
      expect(row?.defaultSerpLanguageCode).toBeNull();
    });
  });

  async function readUnit(projectId: number) {
    const [tracked] = await trackedKeywordRepo.listByProject(projectId);
    const [unit] = await serpKeywordRepo.findByIds([tracked!.serpKeywordId]);
    return { tracked: tracked!, unit: unit! };
  }

  it("fills omitted device, cadence, location and language from the account on keyword create", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "def-kw" });
      const project = await makeProject({ userId: owner.id });
      await updateAccountTrackingSettings(owner.id, {
        defaults: {
          locationCode: 2840,
          languageCode: "en",
          device: "mobile",
          fetchFrequency: "high",
        },
      });

      await createTrackedKeywords(project.id, ["seo"]);
      const { tracked, unit } = await readUnit(project.id);
      expect(tracked.fetchFrequency).toBe("high");
      expect(unit).toMatchObject({
        locationCode: 2840,
        languageCode: "en",
        device: "mobile",
      });
    });
  });

  it("prefers project defaults over account defaults, and the request over both", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "def-chain" });
      const project = await makeProject({ userId: owner.id });
      await projectRepo.updateSerpDefaultsById(project.id, {
        defaultSerpLocationCode: 2276,
        defaultSerpLanguageCode: "de",
      });
      await updateAccountTrackingSettings(owner.id, {
        defaults: {
          locationCode: 2840,
          languageCode: "en",
          device: "mobile",
          fetchFrequency: "low",
        },
      });

      await createTrackedKeywords(project.id, ["projekt"]);
      let { tracked, unit } = await readUnit(project.id);
      // Location and language: project wins. Device and cadence: account.
      expect(unit).toMatchObject({
        locationCode: 2276,
        languageCode: "de",
        device: "mobile",
      });
      expect(tracked.fetchFrequency).toBe("low");

      const other = await makeProject({ userId: owner.id });
      await createTrackedKeywords(other.id, ["explicit"], {
        locationCode: 2826,
        languageCode: "en",
        device: "desktop",
        fetchFrequency: "medium",
      });
      ({ tracked, unit } = await readUnit(other.id));
      expect(unit).toMatchObject({
        locationCode: 2826,
        languageCode: "en",
        device: "desktop",
      });
      expect(tracked.fetchFrequency).toBe("medium");
    });
  });

  it("falls back to the system defaults when nothing is set", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "def-system" });
      const project = await makeProject({ userId: owner.id });

      await createTrackedKeywords(project.id, ["seo"]);
      const { tracked, unit } = await readUnit(project.id);
      expect(unit).toMatchObject({
        locationCode: 2276,
        languageCode: "de",
        device: "desktop",
      });
      expect(tracked.fetchFrequency).toBe("medium");
    });
  });

  it("prices the add estimate with the same defaults the write uses", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "def-estimate" });
      const project = await makeProject({ userId: owner.id });
      const row = {
        ...project,
        userId: owner.id,
        ...(await tracking(project.id)),
      };
      await updateAccountTrackingSettings(owner.id, {
        defaults: { fetchFrequency: "high", device: "mobile" },
      });

      const fromAccount = await estimateAddKeywords(row, { keywords: ["seo"] });
      const explicit = await estimateAddKeywords(row, {
        keywords: ["seo"],
        fetchFrequency: "high",
        device: "mobile",
      });
      expect(fromAccount.monthly).toEqual(explicit.monthly);

      const system = await estimateAddKeywords(row, {
        keywords: ["seo"],
        fetchFrequency: "medium",
      });
      expect(fromAccount.monthly.typicalUsd).toBeGreaterThan(
        system.monthly.typicalUsd,
      );

      // The unit key uses the account's device: a desktop row is not a duplicate.
      await createTrackedKeywords(project.id, ["seo"]);
      const again = await estimateAddKeywords(row, { keywords: ["seo"] });
      expect(again.alreadyTracked).toBe(1);
      const desktop = await estimateAddKeywords(row, {
        keywords: ["seo"],
        device: "desktop",
      });
      expect(desktop.alreadyTracked).toBe(0);
    });
  });
});

async function tracking(projectId: number) {
  const context = await projectRepo.findTrackingContextById(projectId);
  return {
    defaultSerpLocationCode: context!.defaultSerpLocationCode,
    defaultSerpLanguageCode: context!.defaultSerpLanguageCode,
  };
}
