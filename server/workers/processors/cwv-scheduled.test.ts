import { beforeEach, describe, expect, it, vi } from "vitest";

import { processCwvScheduled } from "./cwv-scheduled";

const mocks = vi.hoisted(() => {
  const noopLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  noopLogger.child.mockReturnValue(noopLogger);

  return {
    noopLogger,
    findProjectByIdAsSystem: vi.fn(),
    sampleProjectPages: vi.fn(),
    touchProjectUpdatedAt: vi.fn(async () => {}),
    recordCwvRun: vi.fn(),
    recordFailedCwvRun: vi.fn(async () => {}),
    enqueueProjectRecommendations: vi.fn(async () => {}),
    publishProjectEvent: vi.fn(async () => {}),
    isBrowserlessConfigured: vi.fn(() => true),
    measureUrl: vi.fn(),
  };
});

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => mocks.noopLogger,
}));
vi.mock("../lib/job-logger", () => ({
  jobLogger: () => mocks.noopLogger,
}));
vi.mock("#server/services/projects/access", () => ({
  findProjectByIdAsSystem: mocks.findProjectByIdAsSystem,
}));
vi.mock("#server/services/cwv/scheduled", () => ({
  sampleProjectPages: mocks.sampleProjectPages,
  touchProjectUpdatedAt: mocks.touchProjectUpdatedAt,
}));
vi.mock("#server/services/cwv/runs", () => ({
  recordCwvRun: mocks.recordCwvRun,
  recordFailedCwvRun: mocks.recordFailedCwvRun,
}));
vi.mock("#server/services/recommendations/enqueue", () => ({
  enqueueProjectRecommendations: mocks.enqueueProjectRecommendations,
}));
vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
}));
vi.mock("../lib/browserless", () => ({
  isBrowserlessConfigured: mocks.isBrowserlessConfigured,
}));
vi.mock("../lib/cwv-measure", () => ({
  durationOf: () => 500,
  eventMetrics: (metrics: Record<string, unknown>) => metrics,
  measureUrl: mocks.measureUrl,
}));

describe("processCwvScheduled", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isBrowserlessConfigured.mockReturnValue(true);
  });

  it("skips without running Lighthouse when project.cwvEnabled is false", async () => {
    mocks.findProjectByIdAsSystem.mockResolvedValue({
      id: 15,
      cwvEnabled: false,
    });

    const result = await processCwvScheduled({
      data: { projectId: 15, triggeredBy: "monthly-cron" },
    });

    expect(result).toEqual({
      status: "skipped",
      reason: "cwv-disabled",
      projectId: 15,
      pagesProcessed: 0,
      pagesFailed: 0,
      cwvRuns: [],
    });
    expect(mocks.sampleProjectPages).not.toHaveBeenCalled();
    expect(mocks.measureUrl).not.toHaveBeenCalled();
    expect(mocks.recordCwvRun).not.toHaveBeenCalled();
    expect(mocks.recordFailedCwvRun).not.toHaveBeenCalled();
    expect(mocks.touchProjectUpdatedAt).not.toHaveBeenCalled();
    expect(mocks.publishProjectEvent).not.toHaveBeenCalled();
    expect(mocks.enqueueProjectRecommendations).not.toHaveBeenCalled();
  });

  it("skips without running Lighthouse when Browserless is not configured", async () => {
    mocks.findProjectByIdAsSystem.mockResolvedValue({
      id: 16,
      cwvEnabled: true,
    });
    mocks.isBrowserlessConfigured.mockReturnValue(false);

    const result = await processCwvScheduled({
      data: { projectId: 16, triggeredBy: "monthly-cron" },
    });

    expect(result).toEqual({
      status: "skipped",
      reason: "browserless-not-configured",
      projectId: 16,
      pagesProcessed: 0,
      pagesFailed: 0,
      cwvRuns: [],
    });
    expect(mocks.sampleProjectPages).not.toHaveBeenCalled();
    expect(mocks.measureUrl).not.toHaveBeenCalled();
    expect(mocks.recordCwvRun).not.toHaveBeenCalled();
  });

  it("runs Lighthouse for sampled pages when CWV is enabled and Browserless is configured", async () => {
    mocks.findProjectByIdAsSystem.mockResolvedValue({
      id: 17,
      cwvEnabled: true,
    });
    mocks.sampleProjectPages.mockResolvedValue([
      { id: 101, url: "https://example.com/" },
    ]);
    mocks.measureUrl.mockResolvedValue({
      metrics: {
        lcp: 1.8,
        fid: 10,
        cls: 0.02,
        inp: null,
        ttfb: 200,
        fcp: 0.9,
        si: 1500,
        tbt: 50,
        tti: 2000,
      },
      scores: {
        performanceScore: 95,
        accessibilityScore: 98,
        bestPracticesScore: 100,
        seoScore: 99,
        pwaScore: null,
      },
      failedAudits: [],
      lighthouseVersion: "13.7.0",
      durationMs: 4200,
      result: {},
    });
    mocks.recordCwvRun.mockResolvedValue({ cuid: "cwv_101" });

    const result = await processCwvScheduled({
      data: { projectId: 17, triggeredBy: "monthly-cron" },
    });

    expect(result).toMatchObject({
      status: "success",
      projectId: 17,
      pagesProcessed: 1,
      pagesFailed: 0,
    });
    expect(mocks.measureUrl).toHaveBeenCalledTimes(1);
    expect(mocks.measureUrl).toHaveBeenCalledWith(
      "https://example.com/",
      "mobile",
    );
    expect(mocks.recordCwvRun).toHaveBeenCalledTimes(1);
    expect(mocks.touchProjectUpdatedAt).toHaveBeenCalledWith(17);
    expect(mocks.enqueueProjectRecommendations).toHaveBeenCalledWith(
      17,
      "cwv-scheduled",
    );
  });
});
