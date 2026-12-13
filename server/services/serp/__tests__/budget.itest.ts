import { expect, it, vi } from "vitest";

import * as projectRepo from "#server/repositories/project.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  getAccountTrackingSettings,
  updateAccountTrackingSettings,
} from "#server/services/account/tracking-settings";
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
import { withOwnerLock } from "#server/services/serp/budget";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// The integration setup pins every file to one connection, which would queue
// the writes below even without the owner lock.
vi.hoisted(() => {
  process.env.DB_POOL_MAX = "4";
});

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

async function activeCount(projectId: number) {
  return (await trackedKeywordRepo.listByProject(projectId)).filter(
    (row) => row.active,
  ).length;
}

describeIntegration("SERP monthly budget", () => {
  it("lets keywords past the budget be added, reactivated and measured more often", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-warn" });
      const project = await makeProject({ userId: owner.id });
      const paused = await trackMany(project.id, 120, { active: false });
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 0 });

      expect((await createTrackedKeywords(project.id, ["more"])).created).toBe(
        1,
      );
      expect(
        await updateTrackedKeyword(project.id, paused[0]!, { active: true }),
      ).toEqual({ ok: true });
      await bulkUpdateTrackedKeywords(project.id, paused.slice(1), {
        active: true,
      });
      expect(await activeCount(project.id)).toBe(121);
      expect(
        await bulkUpdateTrackedKeywordFetchFrequency(
          project.id,
          paused,
          "high",
        ),
      ).toEqual({ updated: 120 });
    });
  });

  it("queues a bulk change behind another tracking write of the owner", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-lock" });
      const project = await makeProject({ userId: owner.id });
      const paused = await trackMany(project.id, 3, { active: false });

      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let holder!: Promise<void>;
      await new Promise<void>((locked) => {
        holder = withOwnerLock(project.id, async () => {
          locked();
          await held;
        });
      });

      let finished = false;
      const bulk = bulkUpdateTrackedKeywords(project.id, paused, {
        active: true,
      }).then((result) => {
        finished = true;
        return result;
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(finished).toBe(false);

      release();
      await holder;
      expect(await bulk).toEqual({ updated: 3 });
    });
  });

  it("counts the other projects of the owner, not those of other users", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-sum" });
      const other = await makeUser({ id: "bud-other" });
      const a = await makeProject({ userId: owner.id });
      const b = await makeProject({ userId: owner.id });
      const theirs = await makeProject({ userId: other.id });
      await trackMany(theirs.id, 150, { fetchFrequency: "high" });
      await updateAccountTrackingSettings(owner.id, { monthlyBudgetUsd: 1 });
      const row = { ...b, userId: owner.id, ...(await tracking(b.id)) };
      const keywords = Array.from({ length: 60 }, (_, i) => `b ${i}`);

      const alone = await estimateAddKeywords(
        row,
        { keywords },
        { withBudget: true },
      );
      expect(alone.budget?.exceeds).toBe(false);

      await trackMany(a.id, 100);
      const summed = await estimateAddKeywords(
        row,
        { keywords },
        { withBudget: true },
      );
      expect(summed.budget?.exceeds).toBe(true);
    });
  });

  it("reports no budget when the account has none", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "bud-none" });
      const project = await makeProject({ userId: owner.id });

      const estimate = await estimateAddKeywords(
        { ...project, userId: owner.id, ...(await tracking(project.id)) },
        { keywords: ["x"] },
        { withBudget: true },
      );
      expect(estimate.budget).toBeNull();
    });
  });

  it("reports the budget on the add estimate", async () => {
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

      const small = await estimateAddKeywords(
        row,
        { keywords: ["a"] },
        { withBudget: true },
      );
      expect(small.budget).toMatchObject({ limitUsd: 0.1, exceeds: false });

      const many = Array.from({ length: 200 }, (_, i) => `n ${i}`);
      const large = await estimateAddKeywords(
        row,
        { keywords: many },
        { withBudget: true },
      );
      expect(large.budget?.exceeds).toBe(true);
      expect(large.budget!.forecastAfterUsd).toBeGreaterThan(
        large.budget!.forecastBeforeUsd,
      );

      // Already tracked keywords add nothing, so they cannot exceed.
      const same = await estimateAddKeywords(
        row,
        { keywords: ["existing"] },
        { withBudget: true },
      );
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

  it("does not warn about a pause combined with a higher cadence", async () => {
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

describeIntegration("account settings under concurrency", () => {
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
