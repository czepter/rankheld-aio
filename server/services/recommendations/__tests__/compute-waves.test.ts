/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AllPageRuleFacts } from "#server/repositories/page.repo";

const PROJECT_ID = 42;
const FIXED_NOW = new Date("2026-12-10T12:00:00.000Z");

const mocks = vi.hoisted(() => ({
  findProjectByIdAsSystem: vi.fn(),
  gscPropertyFindByProjectIds: vi.fn(),
  gscDailyLatestDateInRange: vi.fn(),
  queryInsightsCtrBucketAverages: vi.fn(),
  cardListOpen: vi.fn(),
  cardListDoneSince: vi.fn(),
  cardDeleteMany: vi.fn(),
  cardUpdateMany: vi.fn(),
  cardInsertMany: vi.fn(),
  gscDailyQueryRecommendationCandidates: vi.fn(),
  gscDailyQueryTopQueriesByClicks: vi.fn(),
  gscDailyQueryQueryPagePositions: vi.fn(),
  gscDailyPageWindowTotalsByUrls: vi.fn(),
  loadRankStates: vi.fn(),
  openCriticalFindings: vi.fn(),
  auditRunFindLatestCompleted: vi.fn(),
  auditScheduleFindByProject: vi.fn(),
  pageRuleFacts: vi.fn(),
  pageAllRuleFacts: vi.fn(),
  pageCountNotInAnySitemap: vi.fn(),
  pageFindIdentitiesByUrls: vi.fn(),
  keywordCountWithoutTarget: vi.fn(),
  keywordCuidsByNormalizedQueries: vi.fn(),
  serpDepthOfProject: vi.fn(),
  auditPageListForRecommendations: vi.fn(),
  auditPageMedianDistinctInbound: vi.fn(),
  auditPageSuggestLinkSources: vi.fn(),
  auditLinkDistinctInboundCounts: vi.fn(),
  auditFindingListByRunUrlsAndChecks: vi.fn(),
  cwvLatestMobileByPageIds: vi.fn(),
  stepListByCardIds: vi.fn(),
  stepUpsertMany: vi.fn(),
  ruleReplaceForProject: vi.fn(),
  runInTransaction: vi.fn(),
  runUpsert: vi.fn(),
  measureEffects: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  findProjectByIdAsSystem: mocks.findProjectByIdAsSystem,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.gscPropertyFindByProjectIds,
}));
vi.mock("#server/repositories/gsc-daily.repo", () => ({
  latestDateInRange: mocks.gscDailyLatestDateInRange,
}));
vi.mock("#server/repositories/query-insights.repo", () => ({
  ctrBucketAverages: mocks.queryInsightsCtrBucketAverages,
}));
vi.mock("#server/repositories/recommendation-card.repo", () => ({
  listOpen: mocks.cardListOpen,
  listDoneSince: mocks.cardListDoneSince,
  deleteMany: mocks.cardDeleteMany,
  updateMany: mocks.cardUpdateMany,
  insertMany: mocks.cardInsertMany,
}));
vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  recommendationCandidates: mocks.gscDailyQueryRecommendationCandidates,
  topQueriesByClicks: mocks.gscDailyQueryTopQueriesByClicks,
  queryPagePositions: mocks.gscDailyQueryQueryPagePositions,
}));
vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  windowTotalsByUrls: mocks.gscDailyPageWindowTotalsByUrls,
}));
vi.mock("#server/services/recommendations/rank-states", () => ({
  loadRankStates: mocks.loadRankStates,
}));
vi.mock("#server/services/audit/results", () => ({
  openCriticalFindings: mocks.openCriticalFindings,
}));
vi.mock("#server/repositories/audit-run.repo", () => ({
  findLatestCompleted: mocks.auditRunFindLatestCompleted,
}));
vi.mock("#server/repositories/audit-schedule.repo", () => ({
  findByProject: mocks.auditScheduleFindByProject,
}));
vi.mock("#server/repositories/page.repo", () => ({
  ruleFacts: mocks.pageRuleFacts,
  allRuleFacts: mocks.pageAllRuleFacts,
  countNotInAnySitemap: mocks.pageCountNotInAnySitemap,
  findIdentitiesByUrls: mocks.pageFindIdentitiesByUrls,
}));
vi.mock("#server/repositories/keyword-query.repo", () => ({
  countWithoutTarget: mocks.keywordCountWithoutTarget,
  cuidsByNormalizedQueries: mocks.keywordCuidsByNormalizedQueries,
}));
vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: mocks.serpDepthOfProject,
}));
vi.mock("#server/repositories/audit-page.repo", () => ({
  listForRecommendations: mocks.auditPageListForRecommendations,
  medianDistinctInbound: mocks.auditPageMedianDistinctInbound,
  suggestLinkSources: mocks.auditPageSuggestLinkSources,
}));
vi.mock("#server/repositories/audit-link.repo", () => ({
  distinctInboundCounts: mocks.auditLinkDistinctInboundCounts,
}));
vi.mock("#server/repositories/audit-finding.repo", () => ({
  listByRunUrlsAndChecks: mocks.auditFindingListByRunUrlsAndChecks,
}));
vi.mock("#server/repositories/cwv-run.repo", () => ({
  latestMobileByPageIds: mocks.cwvLatestMobileByPageIds,
}));
vi.mock("#server/repositories/recommendation-step.repo", () => ({
  listByCardIds: mocks.stepListByCardIds,
  upsertMany: mocks.stepUpsertMany,
}));
vi.mock("#server/repositories/recommendation-rule.repo", () => ({
  replaceForProject: mocks.ruleReplaceForProject,
}));
vi.mock("#server/repositories/recommendation-run.repo", () => ({
  inTransaction: mocks.runInTransaction,
  upsert: mocks.runUpsert,
}));
vi.mock("#server/services/recommendations/effect", () => ({
  measureEffects: mocks.measureEffects,
}));

import { computeProjectRecommendations } from "#server/services/recommendations/compute";

function makeOverlapAllRuleFacts(): AllPageRuleFacts {
  const overlapUrl = {
    url: "https://www.example.com/broken-noindex",
    statusCode: 404,
    checkedAt: "2026-12-09T10:00:00.000Z",
    clicks: 40,
  };
  return {
    "http-errors": {
      count: 1,
      clicks: 40,
      clientErrors: 1,
      serverErrors: 0,
      exampleUrl: overlapUrl.url,
      exampleClicks: 40,
      urls: [overlapUrl],
    },
    noindex: {
      count: 1,
      clicks: 40,
      clientErrors: 1,
      serverErrors: 0,
      exampleUrl: overlapUrl.url,
      exampleClicks: 40,
      urls: [overlapUrl],
    },
    "canonical-elsewhere": {
      count: 1,
      clicks: 15,
      clientErrors: 0,
      serverErrors: 0,
      exampleUrl: "https://www.example.com/alt",
      exampleClicks: 15,
      urls: [
        {
          url: "https://www.example.com/alt",
          statusCode: 200,
          checkedAt: "2026-12-09T10:00:00.000Z",
          clicks: 15,
        },
      ],
    },
  };
}

function wireStandardFixture() {
  mocks.findProjectByIdAsSystem.mockResolvedValue({
    id: PROJECT_ID,
    cuid: "proj_rec_waves",
    rootUrl: "https://www.example.com/",
  });
  mocks.gscPropertyFindByProjectIds.mockResolvedValue([{ id: 10 }]);
  mocks.gscDailyLatestDateInRange.mockResolvedValue("2026-12-09");
  mocks.queryInsightsCtrBucketAverages.mockResolvedValue({
    top3: 0.25,
    top4to10: 0.08,
  });
  mocks.cardListOpen.mockResolvedValue([]);
  mocks.cardListDoneSince.mockResolvedValue([]);
  mocks.cardDeleteMany.mockResolvedValue(undefined);
  mocks.cardUpdateMany.mockResolvedValue(undefined);
  mocks.cardInsertMany.mockResolvedValue([
    { id: 101, pageUrl: "https://www.example.com/a" },
  ]);

  mocks.gscDailyQueryRecommendationCandidates.mockResolvedValue([
    {
      pageUrl: "https://www.example.com/a",
      query: "schuhe kaufen",
      kind: "reach",
      clicks: 5,
      impressions: 280,
      position: 8,
      possibleClicks: 17,
    },
  ]);
  mocks.loadRankStates.mockResolvedValue([]);
  mocks.openCriticalFindings.mockResolvedValue({
    runCuid: "audit-1",
    count: 2,
  });
  mocks.auditRunFindLatestCompleted.mockResolvedValue({
    id: 7,
    cuid: "audit-1",
    finishedAt: new Date("2026-12-01T10:00:00.000Z"),
  });
  mocks.auditScheduleFindByProject.mockResolvedValue(null);
  mocks.pageAllRuleFacts.mockResolvedValue(makeOverlapAllRuleFacts());
  mocks.pageCountNotInAnySitemap.mockResolvedValue({
    count: 1,
    exampleUrl: "https://www.example.com/orphan",
    urls: [
      {
        url: "https://www.example.com/orphan",
        statusCode: 200,
        checkedAt: "2026-12-09T10:00:00.000Z",
        clicks: null,
      },
    ],
  });
  mocks.keywordCountWithoutTarget.mockResolvedValue({
    count: 0,
    example: null,
  });
  mocks.gscDailyQueryTopQueriesByClicks.mockResolvedValue([
    { query: "schuhe kaufen", clicks: 50 },
  ]);
  mocks.serpDepthOfProject.mockResolvedValue(100);

  mocks.auditPageListForRecommendations.mockResolvedValue([
    {
      id: 501,
      url: "https://www.example.com/a",
      crawlResult: "fetched",
      title: "Sehr langer Titel ohne das gesuchte Wort",
      h1Texts: ["Willkommen"],
      wordCount: 120,
    },
  ]);
  mocks.pageFindIdentitiesByUrls.mockResolvedValue([
    {
      id: 901,
      cuid: "page_a",
      url: "https://www.example.com/a",
      title: "Page A",
    },
  ]);

  mocks.gscDailyPageWindowTotalsByUrls.mockResolvedValue([
    {
      pageUrl: "https://www.example.com/a",
      clicks: 28,
      impressions: 280,
    },
  ]);
  mocks.gscDailyQueryQueryPagePositions.mockResolvedValue([
    {
      pageUrl: "https://www.example.com/a",
      query: "schuhe kaufen",
      position: 9.2,
    },
  ]);
  mocks.keywordCuidsByNormalizedQueries.mockResolvedValue(new Map());
  mocks.cwvLatestMobileByPageIds.mockResolvedValue([
    {
      pageId: 901,
      capturedAt: "2026-12-05T09:00:00.000Z",
      lcp: 4500,
      inp: null,
      cls: 0.02,
    },
  ]);
  mocks.auditLinkDistinctInboundCounts.mockResolvedValue(new Map([[501, 0]]));
  mocks.auditPageMedianDistinctInbound.mockResolvedValue(4);
  mocks.auditFindingListByRunUrlsAndChecks.mockResolvedValue([
    {
      url: "https://www.example.com/a",
      checkId: "title-too-long",
      value: { length: 75 },
    },
  ]);
  mocks.stepListByCardIds.mockResolvedValue([]);
  mocks.auditPageSuggestLinkSources.mockResolvedValue([]);
  mocks.measureEffects.mockResolvedValue(new Map());
  mocks.ruleReplaceForProject.mockResolvedValue(undefined);
  mocks.stepUpsertMany.mockResolvedValue(undefined);
  mocks.runUpsert.mockResolvedValue(undefined);
  mocks.runInTransaction.mockImplementation(
    async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  );
}

describe("computeProjectRecommendations rule-facts merge & hypertable wave caps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wireStandardFixture();
  });

  it("calls allRuleFacts once (0 calls to ruleFacts) and keeps peak concurrent hypertable scans <= 2 across Wave 1 and Wave 2", async () => {
    type QueryPool = "hypertable" | "standard";
    type PendingCall = {
      name: string;
      pool: QueryPool;
      release: () => void;
    };

    const pending: PendingCall[] = [];
    let inFlightHypertable = 0;
    let inFlightTotal = 0;
    let maxHypertable = 0;
    let maxTotal = 0;
    const waves: Array<Array<{ name: string; pool: QueryPool }>> = [];

    const instrument = <T extends (...args: never[]) => Promise<unknown>>(
      mockFn: ReturnType<typeof vi.fn>,
      name: string,
      pool: QueryPool,
    ) => {
      const impl = mockFn.getMockImplementation() as T;
      mockFn.mockImplementation((...args: Parameters<T>) => {
        inFlightTotal += 1;
        if (pool === "hypertable") inFlightHypertable += 1;
        maxTotal = Math.max(maxTotal, inFlightTotal);
        maxHypertable = Math.max(maxHypertable, inFlightHypertable);

        return new Promise((resolve, reject) => {
          pending.push({
            name,
            pool,
            release: () => {
              Promise.resolve()
                .then(() => impl(...args))
                .then(
                  (value) => {
                    inFlightTotal -= 1;
                    if (pool === "hypertable") inFlightHypertable -= 1;
                    resolve(value);
                  },
                  (err) => {
                    inFlightTotal -= 1;
                    if (pool === "hypertable") inFlightHypertable -= 1;
                    reject(err);
                  },
                );
            },
          });
        });
      });
    };

    // Hypertable reads across setup, Wave 1, Wave 2, and effects:
    instrument(
      mocks.gscDailyLatestDateInRange,
      "latestDateInRange",
      "hypertable",
    );
    instrument(
      mocks.queryInsightsCtrBucketAverages,
      "ctrBucketAverages",
      "hypertable",
    );
    // Wave 1 (5 hypertables):
    instrument(
      mocks.gscDailyQueryRecommendationCandidates,
      "recommendationCandidates",
      "hypertable",
    );
    instrument(mocks.loadRankStates, "loadRankStates", "hypertable");
    instrument(mocks.pageAllRuleFacts, "allRuleFacts", "hypertable");
    instrument(
      mocks.pageCountNotInAnySitemap,
      "countNotInAnySitemap",
      "hypertable",
    );
    instrument(
      mocks.gscDailyQueryTopQueriesByClicks,
      "topQueriesByClicks",
      "hypertable",
    );
    // Wave 2 (3 hypertables, including cwv_runs!):
    instrument(
      mocks.gscDailyPageWindowTotalsByUrls,
      "windowTotalsByUrls",
      "hypertable",
    );
    instrument(
      mocks.gscDailyQueryQueryPagePositions,
      "queryPagePositions",
      "hypertable",
    );
    instrument(
      mocks.cwvLatestMobileByPageIds,
      "latestMobileByPageIds",
      "hypertable",
    );

    // Standard-table reads across setup, Wave 1, candidate lookups, and Wave 2:
    instrument(
      mocks.findProjectByIdAsSystem,
      "findProjectByIdAsSystem",
      "standard",
    );
    instrument(
      mocks.gscPropertyFindByProjectIds,
      "gscPropertyFindByProjectIds",
      "standard",
    );
    instrument(mocks.cardListOpen, "cardListOpen", "standard");
    instrument(mocks.openCriticalFindings, "openCriticalFindings", "standard");
    instrument(
      mocks.auditRunFindLatestCompleted,
      "auditRunFindLatestCompleted",
      "standard",
    );
    instrument(
      mocks.auditScheduleFindByProject,
      "auditScheduleFindByProject",
      "standard",
    );
    instrument(
      mocks.keywordCountWithoutTarget,
      "countWithoutTarget",
      "standard",
    );
    instrument(mocks.cardListDoneSince, "listDoneSince", "standard");
    instrument(mocks.serpDepthOfProject, "serpDepthOfProject", "standard");
    instrument(
      mocks.auditPageListForRecommendations,
      "listForRecommendations",
      "standard",
    );
    instrument(
      mocks.pageFindIdentitiesByUrls,
      "findIdentitiesByUrls",
      "standard",
    );
    instrument(
      mocks.keywordCuidsByNormalizedQueries,
      "cuidsByNormalizedQueries",
      "standard",
    );
    instrument(mocks.stepListByCardIds, "stepListByCardIds", "standard");
    instrument(
      mocks.auditLinkDistinctInboundCounts,
      "distinctInboundCounts",
      "standard",
    );
    instrument(
      mocks.auditPageMedianDistinctInbound,
      "medianDistinctInbound",
      "standard",
    );
    instrument(
      mocks.auditFindingListByRunUrlsAndChecks,
      "listByRunUrlsAndChecks",
      "standard",
    );
    instrument(
      mocks.auditPageSuggestLinkSources,
      "suggestLinkSources",
      "standard",
    );

    const promise = computeProjectRecommendations(PROJECT_ID, FIXED_NOW);

    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
    };

    let finished = false;
    void promise.finally(() => {
      finished = true;
    });

    while (!finished) {
      await flushMicrotasks();
      if (pending.length === 0) break;
      const batch = pending.splice(0, pending.length);
      waves.push(batch.map(({ name, pool }) => ({ name, pool })));
      for (const item of batch) {
        item.release();
      }
    }

    const summary = await promise;

    // 3 ruleFacts calls collapsed into 1 allRuleFacts call.
    expect(mocks.pageAllRuleFacts).toHaveBeenCalledTimes(1);
    expect(mocks.pageAllRuleFacts).toHaveBeenCalledWith(PROJECT_ID, [10], {
      startDate: "2026-11-12",
      endDate: "2026-12-09",
    });
    expect(mocks.pageRuleFacts).not.toHaveBeenCalled();

    // Strict concurrency ceilings: <= 2 hypertables and <= 6 pool checkouts (actual <= 4).
    expect(maxHypertable).toBe(2);
    expect(maxTotal).toBeLessThanOrEqual(4);

    for (const wave of waves) {
      const hypertableCount = wave.filter(
        (q) => q.pool === "hypertable",
      ).length;
      expect(hypertableCount).toBeLessThanOrEqual(2);
      expect(wave.length).toBeLessThanOrEqual(4);
    }

    // Confirm countNotInAnySitemap (Wave 1b) and latestMobileByPageIds (Wave 2b) were scheduled
    // in separate waves from the other hypertable pairs.
    const waveNames = waves.map((w) => w.map((q) => q.name));
    expect(waveNames).toContainEqual(
      expect.arrayContaining(["allRuleFacts", "countNotInAnySitemap"]),
    );
    expect(waveNames).toContainEqual(
      expect.arrayContaining(["windowTotalsByUrls", "queryPagePositions"]),
    );
    const cwvWave = waveNames.find((names) =>
      names.includes("latestMobileByPageIds"),
    );
    expect(cwvWave).toBeDefined();
    expect(cwvWave).not.toContain("windowTotalsByUrls");
    expect(cwvWave).not.toContain("queryPagePositions");

    // Overlapping page rule outputs preserved: all 3 page rules + audit critical + tidy rules.
    expect(summary).toMatchObject({
      projectId: PROJECT_ID,
      hasWindow: true,
      fixRules: 4, // http-errors, noindex, canonical-elsewhere, audit-critical
      tidyRules: 2, // sitemap-missing, untracked-top-queries
      openCards: 1,
      inserted: 1,
    });
    const replacedRules = mocks.ruleReplaceForProject.mock
      .calls[0]?.[2] as Array<{
      ruleKey: string;
      count: number;
      urls: Array<{ url: string }> | null;
    }>;
    const ruleByKey = new Map(replacedRules.map((r) => [r.ruleKey, r]));
    expect(ruleByKey.get("fix-http-errors")?.urls?.[0]?.url).toBe(
      "https://www.example.com/broken-noindex",
    );
    expect(ruleByKey.get("fix-noindex-with-traffic")?.urls?.[0]?.url).toBe(
      "https://www.example.com/broken-noindex",
    );
    expect(ruleByKey.get("fix-canonical-elsewhere")?.urls?.[0]?.url).toBe(
      "https://www.example.com/alt",
    );
  });

  it("maintains <= 2 concurrent hypertables under skewed completion timings", async () => {
    let inFlightHypertable = 0;
    let inFlightTotal = 0;
    let maxHypertable = 0;
    let maxTotal = 0;

    const wrapDelayed = <T extends (...args: never[]) => Promise<unknown>>(
      mockFn: ReturnType<typeof vi.fn>,
      isHypertable: boolean,
      delayMs: number,
    ) => {
      const impl = mockFn.getMockImplementation() as T;
      mockFn.mockImplementation(async (...args: Parameters<T>) => {
        inFlightTotal += 1;
        if (isHypertable) inFlightHypertable += 1;
        maxTotal = Math.max(maxTotal, inFlightTotal);
        maxHypertable = Math.max(maxHypertable, inFlightHypertable);
        try {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          return await impl(...args);
        } finally {
          inFlightTotal -= 1;
          if (isHypertable) inFlightHypertable -= 1;
        }
      });
    };

    wrapDelayed(mocks.gscDailyQueryRecommendationCandidates, true, 10);
    wrapDelayed(mocks.loadRankStates, true, 2);
    wrapDelayed(mocks.pageAllRuleFacts, true, 8);
    wrapDelayed(mocks.pageCountNotInAnySitemap, true, 3);
    wrapDelayed(mocks.gscDailyQueryTopQueriesByClicks, true, 5);
    wrapDelayed(mocks.gscDailyPageWindowTotalsByUrls, true, 9);
    wrapDelayed(mocks.gscDailyQueryQueryPagePositions, true, 2);
    wrapDelayed(mocks.cwvLatestMobileByPageIds, true, 4);

    wrapDelayed(mocks.openCriticalFindings, false, 6);
    wrapDelayed(mocks.auditRunFindLatestCompleted, false, 1);
    wrapDelayed(mocks.auditScheduleFindByProject, false, 4);
    wrapDelayed(mocks.keywordCountWithoutTarget, false, 1);
    wrapDelayed(mocks.cardListDoneSince, false, 2);
    wrapDelayed(mocks.serpDepthOfProject, false, 1);

    await computeProjectRecommendations(PROJECT_ID, FIXED_NOW);

    expect(maxHypertable).toBeLessThanOrEqual(2);
    expect(maxTotal).toBeLessThanOrEqual(4);
  });
});
