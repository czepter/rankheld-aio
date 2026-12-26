import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listByProject: vi.fn(),
  findByIds: vi.fn(),
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: mocks.listByProject,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: mocks.findByIds,
}));
// Account defaults and the budget need the database; this file prices only.
vi.mock("#server/services/account/tracking-settings", () => ({
  getAccountTrackingSettings: vi.fn().mockResolvedValue({
    monthlyBudgetUsd: null,
    defaults: {
      locationCode: null,
      languageCode: null,
      device: null,
      fetchFrequency: null,
    },
  }),
}));
vi.mock("../budget", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../budget")>()),
  checkSerpBudget: vi.fn().mockResolvedValue(null),
}));
// The measurement quota needs the database too.
vi.mock("../measurement-quota", () => ({
  checkMeasurementQuota: vi.fn().mockResolvedValue(null),
  getProjectMeasurementQuota: vi.fn().mockResolvedValue(null),
}));
// Retries come from the environment in production and depth from the account.
// Pin both so the arithmetic here does not depend on a developer's .env.
vi.mock("#server/services/spend/serp-constants", () => ({
  SERP_MEASUREMENT_MAX_RETRIES: 2,
}));
vi.mock("../constants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../constants")>();
  return {
    ...actual,
    SERP_MEASUREMENT_MAX_RETRIES: 2,
  };
});
vi.mock("../depth", () => ({
  serpDepthOfAccount: vi.fn().mockResolvedValue(20),
  serpDepthOfProject: vi.fn().mockResolvedValue(20),
}));

const { estimateAddKeywords, estimateBulkKeywords, getProjectMonthlyForecast } =
  await import("../cost-estimate");
const { checkSerpBudget } = await import("../budget");

const project = {
  id: 7,
  userId: "user-1",
  defaultSerpLocationCode: 2276,
  defaultSerpLanguageCode: "de",
};

type TrackedRow = {
  id: number;
  cuid: string;
  projectId: number;
  serpKeywordId: number;
  keyword: string;
  normalizedKeyword: string;
  active: boolean;
  fetchFrequency: string;
};

function tracked(
  serpKeywordId: number,
  keyword: string,
  overrides: Partial<TrackedRow> = {},
): TrackedRow {
  return {
    id: serpKeywordId,
    cuid: `tk-${serpKeywordId}`,
    projectId: 7,
    serpKeywordId,
    keyword,
    normalizedKeyword: keyword.toLowerCase(),
    active: true,
    fetchFrequency: "medium",
    ...overrides,
  };
}

function unit(
  id: number,
  normalizedKeyword: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    keyword: normalizedKeyword,
    normalizedKeyword,
    locationCode: 2276,
    languageCode: "de",
    device: "desktop",
    ...overrides,
  };
}

beforeEach(() => {
  mocks.listByProject.mockReset().mockResolvedValue([]);
  mocks.findByIds.mockReset().mockResolvedValue([]);
});

describe("estimateAddKeywords", () => {
  it("checks the account budget only when asked to", async () => {
    vi.mocked(checkSerpBudget).mockClear();
    const without = await estimateAddKeywords(project, { keywords: ["seo"] });
    expect(without.budget).toBeNull();
    expect(checkSerpBudget).not.toHaveBeenCalled();

    await estimateAddKeywords(
      project,
      { keywords: ["seo"] },
      { withBudget: true },
    );
    expect(checkSerpBudget).toHaveBeenCalledTimes(1);
  });

  it("prices one new keyword: first task plus one volume task", async () => {
    const result = await estimateAddKeywords(project, { keywords: ["seo"] });

    expect(result.newKeywords).toBe(1);
    expect(result.alreadyTracked).toBe(0);
    expect(result.depth).toBe(20);
    expect(result.pagesPerTask).toBe(2);
    expect(result.pricesAsOf).toBe("2026-12-07");
    expect(result.oneTime.typicalUsd).toBeCloseTo(0.0618, 4);
    expect(result.oneTime.worstCaseUsd).toBeCloseTo(0.0654, 4);
  });

  it("prices the monthly cost on the chosen cadence", async () => {
    const result = await estimateAddKeywords(project, {
      keywords: Array.from({ length: 100 }, (_, i) => `keyword ${i}`),
      fetchFrequency: "medium",
    });

    expect(result.newKeywords).toBe(100);
    expect(result.monthly.typicalUsd).toBeCloseTo(0.7827, 4);
    expect(result.monthly.worstCaseUsd).toBeCloseTo(2.348, 3);
  });

  it("does not charge keywords the project already tracks as the same unit", async () => {
    mocks.listByProject.mockResolvedValue([tracked(1, "seo")]);
    mocks.findByIds.mockResolvedValue([unit(1, "seo")]);

    const result = await estimateAddKeywords(project, {
      keywords: ["SEO", "rank tracker"],
    });

    expect(result.alreadyTracked).toBe(1);
    expect(result.newKeywords).toBe(1);
    expect(result.oneTime.typicalUsd).toBeCloseTo(0.0618, 4);
  });

  it("treats the same keyword on another device as new", async () => {
    mocks.listByProject.mockResolvedValue([tracked(1, "seo")]);
    mocks.findByIds.mockResolvedValue([unit(1, "seo", { device: "mobile" })]);

    const result = await estimateAddKeywords(project, {
      keywords: ["seo"],
      device: "desktop",
    });

    expect(result.alreadyTracked).toBe(0);
    expect(result.newKeywords).toBe(1);
  });

  it("treats the same keyword in another location as new", async () => {
    mocks.listByProject.mockResolvedValue([tracked(1, "seo")]);
    mocks.findByIds.mockResolvedValue([unit(1, "seo", { locationCode: 2840 })]);

    const result = await estimateAddKeywords(project, { keywords: ["seo"] });

    expect(result.alreadyTracked).toBe(0);
  });

  it("falls back to the project's default location and language", async () => {
    mocks.listByProject.mockResolvedValue([tracked(1, "seo")]);
    mocks.findByIds.mockResolvedValue([
      unit(1, "seo", { locationCode: 2840, languageCode: "en" }),
    ]);

    const result = await estimateAddKeywords(
      {
        id: 7,
        defaultSerpLocationCode: 2840,
        defaultSerpLanguageCode: "en",
      },
      { keywords: ["seo"] },
    );

    expect(result.alreadyTracked).toBe(1);
  });

  it("collapses duplicates like createTrackedKeywords does", async () => {
    const result = await estimateAddKeywords(project, {
      keywords: ["seo", "  SEO ", "seo   "],
    });

    expect(result.newKeywords).toBe(1);
  });

  it("charges a keyword with a search operator five times", async () => {
    const result = await estimateAddKeywords(project, {
      keywords: ["site:example.com"],
    });

    expect(result.operatorKeywords).toBe(1);
    // 5 × 0.0018 + 0.06 volume
    expect(result.oneTime.typicalUsd).toBeCloseTo(0.069, 4);
  });

  it("returns zero for a batch that is already fully tracked", async () => {
    mocks.listByProject.mockResolvedValue([tracked(1, "seo")]);
    mocks.findByIds.mockResolvedValue([unit(1, "seo")]);

    const result = await estimateAddKeywords(project, { keywords: ["seo"] });

    expect(result.newKeywords).toBe(0);
    expect(result.oneTime).toEqual({ typicalUsd: 0, worstCaseUsd: 0 });
    expect(result.monthly).toEqual({ typicalUsd: 0, worstCaseUsd: 0 });
  });

  it("counts inactive rows as already tracked (the insert would be skipped)", async () => {
    mocks.listByProject.mockResolvedValue([
      tracked(1, "seo", { active: false }),
    ]);
    mocks.findByIds.mockResolvedValue([unit(1, "seo")]);

    const result = await estimateAddKeywords(project, { keywords: ["seo"] });

    expect(result.alreadyTracked).toBe(1);
  });
});

describe("estimateBulkKeywords", () => {
  const rows = [
    tracked(1, "alpha", { fetchFrequency: "medium" }),
    tracked(2, "beta", { fetchFrequency: "high" }),
    tracked(3, "gamma", { fetchFrequency: "medium", active: false }),
    tracked(4, "unselected", { fetchFrequency: "high" }),
  ];

  it("prices only the selected rows of the project", async () => {
    mocks.listByProject.mockResolvedValue(rows);

    const result = await estimateBulkKeywords(7, [
      "tk-1",
      "tk-2",
      "tk-3",
      "tk-of-another-project",
    ]);

    expect(result.matched).toBe(3);
    // active: medium 0.0018*30.4375/7 + high 0.0018*30.4375
    expect(result.current.typicalUsd).toBeCloseTo(
      0.0018 * (30.4375 / 7) + 0.0018 * 30.4375,
      5,
    );
    expect(result.current.worstCaseUsd).toBeCloseTo(
      (0.0018 * (30.4375 / 7) + 0.0018 * 30.4375) * 3,
      5,
    );
  });

  it("does not change the result for ids that belong to another project", async () => {
    mocks.listByProject.mockResolvedValue(rows);

    const without = await estimateBulkKeywords(7, ["tk-1"]);
    const withForeign = await estimateBulkKeywords(7, ["tk-1", "tk-foreign"]);

    expect(withForeign).toEqual(without);
  });

  it("prices every cadence for the selected active rows", async () => {
    mocks.listByProject.mockResolvedValue(rows);

    const result = await estimateBulkKeywords(7, ["tk-1", "tk-2", "tk-3"]);

    // two active rows move to the chosen cadence; the paused one stays free
    expect(result.byFrequency.low.typicalUsd).toBeCloseTo(
      2 * 0.0018 * (30.4375 / 30),
      5,
    );
    expect(result.byFrequency.medium.typicalUsd).toBeCloseTo(
      2 * 0.0018 * (30.4375 / 7),
      5,
    );
    expect(result.byFrequency.high.typicalUsd).toBeCloseTo(
      2 * 0.0018 * 30.4375,
      5,
    );
  });

  it("prices every cadence for paused rows too in byFrequencyAll", async () => {
    mocks.listByProject.mockResolvedValue(rows);

    const paused = await estimateBulkKeywords(7, ["tk-3"]);

    // byFrequency covers active rows only, so a paused row leaves it at zero
    expect(paused.byFrequency.high).toEqual({ typicalUsd: 0, worstCaseUsd: 0 });
    expect(paused.byFrequencyAll.high.typicalUsd).toBeCloseTo(
      0.0018 * 30.4375,
      5,
    );
    expect(paused.byFrequencyAll.low.typicalUsd).toBeCloseTo(
      0.0018 * (30.4375 / 30),
      5,
    );

    const mixed = await estimateBulkKeywords(7, ["tk-1", "tk-3"]);
    expect(mixed.byFrequencyAll.medium.typicalUsd).toBeCloseTo(
      2 * 0.0018 * (30.4375 / 7),
      5,
    );
  });

  it("prices reactivating the selected paused rows at their own cadence", async () => {
    mocks.listByProject.mockResolvedValue(rows);

    const result = await estimateBulkKeywords(7, ["tk-3"]);

    expect(result.current).toEqual({ typicalUsd: 0, worstCaseUsd: 0 });
    expect(result.reactivate.typicalUsd).toBeCloseTo(0.0018 * (30.4375 / 7), 5);
  });

  it("applies the operator factor to selected keywords", async () => {
    mocks.listByProject.mockResolvedValue([
      tracked(1, "site:example.com", { fetchFrequency: "low" }),
    ]);

    const result = await estimateBulkKeywords(7, ["tk-1"]);

    expect(result.current.typicalUsd).toBeCloseTo(0.009 * (30.4375 / 30), 5);
  });
});

describe("getProjectMonthlyForecast", () => {
  it("sums active rows and adds one volume refresh per location/language", async () => {
    mocks.listByProject.mockResolvedValue([
      tracked(1, "a", { fetchFrequency: "medium" }),
      tracked(2, "b", { fetchFrequency: "medium" }),
      tracked(3, "c", { fetchFrequency: "medium" }),
      tracked(4, "paused", { active: false }),
    ]);
    mocks.findByIds.mockResolvedValue([
      unit(1, "a"),
      unit(2, "b"),
      unit(3, "c", { languageCode: "en" }),
    ]);

    const result = await getProjectMonthlyForecast(7);

    expect(result.keywords).toBe(3);
    expect(result.serp.typicalUsd).toBeCloseTo(3 * (0.0018 * (30.4375 / 7)), 5);
    expect(result.serp.worstCaseUsd).toBeCloseTo(
      3 * (0.0018 * (30.4375 / 7)) * 3,
      5,
    );
    // de and en: two volume tasks
    expect(result.volumeUsd).toBeCloseTo(0.12, 6);
    expect(result.total.typicalUsd).toBeCloseTo(
      3 * (0.0018 * (30.4375 / 7)) + 0.12,
      5,
    );
    expect(result.total.worstCaseUsd).toBeCloseTo(
      3 * (0.0018 * (30.4375 / 7)) * 3 + 0.12,
      5,
    );
  });

  it("is empty for a project without active rows", async () => {
    mocks.listByProject.mockResolvedValue([
      tracked(1, "paused", { active: false }),
    ]);

    const result = await getProjectMonthlyForecast(7);

    expect(result.keywords).toBe(0);
    expect(result.volumeUsd).toBe(0);
    expect(result.total).toEqual({ typicalUsd: 0, worstCaseUsd: 0 });
    expect(mocks.findByIds).not.toHaveBeenCalled();
  });
});

describe("the CostEstimate every rank-tracking estimate carries", () => {
  const assumptionKeys = (assumptions: { key: string }[]) =>
    assumptions.map((assumption) => assumption.key);

  it("add: one new keyword is the one-time range with depth and retries as assumptions", async () => {
    const result = await estimateAddKeywords(project, { keywords: ["seo"] });

    expect(result.estimate.units).toBe(1);
    expect(result.estimate.expectedUsd).toBeCloseTo(result.oneTime.typicalUsd);
    expect(result.estimate.maxUsd).toBeCloseTo(result.oneTime.worstCaseUsd);
    expect(result.estimate.pricesAsOf).toBe("2026-12-07");
    expect(assumptionKeys(result.estimate.assumptions)).toEqual([
      "depth",
      "retries",
    ]);
  });

  it("add: names the operator keywords as an assumption", async () => {
    const result = await estimateAddKeywords(project, {
      keywords: ["site:example.com"],
    });

    expect(assumptionKeys(result.estimate.assumptions)).toContain("operators");
  });

  it("add: nothing new is zero, so the confirm step is skipped", async () => {
    mocks.listByProject.mockResolvedValue([tracked(1, "seo")]);
    mocks.findByIds.mockResolvedValue([unit(1, "seo")]);

    const result = await estimateAddKeywords(project, { keywords: ["seo"] });

    expect(result.estimate.maxUsd).toBe(0);
    expect(result.estimate.units).toBe(0);
  });

  it("bulk: without an action there is no rise", async () => {
    mocks.listByProject.mockResolvedValue([tracked(1, "alpha")]);

    const result = await estimateBulkKeywords(7, ["tk-1"]);

    expect(result.estimate.maxUsd).toBe(0);
  });

  it("bulk: reactivating a paused row is its monthly cost, pausing is free", async () => {
    mocks.listByProject.mockResolvedValue([
      tracked(3, "gamma", { fetchFrequency: "medium", active: false }),
    ]);

    const reactivate = await estimateBulkKeywords(7, ["tk-3"], {
      active: true,
    });
    expect(reactivate.estimate.expectedUsd).toBeCloseTo(
      0.0018 * (30.4375 / 7),
      5,
    );
    expect(reactivate.estimate.units).toBe(1);
    expect(assumptionKeys(reactivate.estimate.assumptions)[0]).toBe(
      "monthlyRise",
    );

    const pause = await estimateBulkKeywords(7, ["tk-3"], { active: false });
    expect(pause.estimate.maxUsd).toBe(0);
  });

  it("bulk: a slower cadence is free, a faster one costs the difference", async () => {
    mocks.listByProject.mockResolvedValue([
      tracked(1, "alpha", { fetchFrequency: "medium" }),
    ]);

    const slower = await estimateBulkKeywords(7, ["tk-1"], {
      fetchFrequency: "low",
    });
    expect(slower.estimate.maxUsd).toBe(0);

    const faster = await estimateBulkKeywords(7, ["tk-1"], {
      fetchFrequency: "high",
    });
    expect(faster.estimate.expectedUsd).toBeCloseTo(
      0.0018 * 30.4375 - 0.0018 * (30.4375 / 7),
      5,
    );
  });

  it("forecast: the estimate is the monthly total", async () => {
    mocks.listByProject.mockResolvedValue([
      tracked(1, "a", { fetchFrequency: "medium" }),
    ]);
    mocks.findByIds.mockResolvedValue([unit(1, "a")]);

    const result = await getProjectMonthlyForecast(7);

    expect(result.estimate.expectedUsd).toBeCloseTo(result.total.typicalUsd);
    expect(result.estimate.maxUsd).toBeCloseTo(result.total.worstCaseUsd);
    expect(assumptionKeys(result.estimate.assumptions)[0]).toBe(
      "monthlyForecast",
    );
  });
});
