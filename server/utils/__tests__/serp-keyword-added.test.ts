import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serpEnqueueAdd: vi.fn(),
  serpDepthOfProject: vi.fn(),
  listByUnitsOnDate: vi.fn(),
  enqueueVolumeFirstMeasurement: vi.fn(),
  enqueueOwnPositionFill: vi.fn(),
  enqueueProjectRecommendations: vi.fn(),
}));

vi.mock("#server/workers/queues", () => ({
  queues: {
    serpEnqueue: {
      add: mocks.serpEnqueueAdd,
    },
  },
}));

vi.mock("#server/services/serp/depth", () => ({
  instanceSerpDepth: () => 20,
  serpDepthOfProject: mocks.serpDepthOfProject,
}));

vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsOnDate: mocks.listByUnitsOnDate,
}));

vi.mock("#server/utils/serp-volume-enqueue", () => ({
  enqueueVolumeFirstMeasurement: mocks.enqueueVolumeFirstMeasurement,
}));

vi.mock("#server/utils/serp-own-positions-enqueue", () => ({
  enqueueOwnPositionFill: mocks.enqueueOwnPositionFill,
}));

vi.mock("#server/services/recommendations/enqueue", () => ({
  enqueueProjectRecommendations: mocks.enqueueProjectRecommendations,
}));

const { afterTrackedKeywordsAdded } = await import("../serp-keyword-added");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.serpEnqueueAdd.mockResolvedValue(undefined);
  mocks.enqueueVolumeFirstMeasurement.mockResolvedValue(undefined);
  mocks.enqueueOwnPositionFill.mockResolvedValue(undefined);
  mocks.enqueueProjectRecommendations.mockResolvedValue(undefined);
});

describe("afterTrackedKeywordsAdded", () => {
  it("skips enqueueing a duplicate SERP task when already measured today at >= project depth, while still filling own positions", async () => {
    mocks.serpDepthOfProject.mockResolvedValue(20);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 101,
        status: "ok",
        depthRequested: 20,
        failedPages: [],
      },
    ]);

    await afterTrackedKeywordsAdded(2, {
      created: 1,
      skipped: 0,
      serpKeywordIds: [101],
    });

    expect(mocks.serpEnqueueAdd).not.toHaveBeenCalled();
    expect(mocks.enqueueOwnPositionFill).toHaveBeenCalledWith(2);
    expect(mocks.enqueueVolumeFirstMeasurement).toHaveBeenCalledWith([101]);
    expect(mocks.enqueueProjectRecommendations).toHaveBeenCalledWith(
      2,
      "tracked-keyword-added",
    );
  });

  it("enqueues the SERP task when Project B requires depth 50 and today's measurement only had depth 20", async () => {
    mocks.serpDepthOfProject.mockResolvedValue(50);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 101,
        status: "ok",
        depthRequested: 20,
        failedPages: [],
      },
    ]);

    await afterTrackedKeywordsAdded(2, {
      created: 1,
      skipped: 0,
      serpKeywordIds: [101],
    });

    expect(mocks.serpEnqueueAdd).toHaveBeenCalledTimes(1);
    expect(mocks.serpEnqueueAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^serp-first-\d+$/),
      {
        serpKeywordIds: [101],
        triggeredBy: "keyword-added",
        firstMeasurementForProjectId: 2,
      },
    );
    expect(mocks.enqueueOwnPositionFill).toHaveBeenCalledWith(2);
  });

  it("enqueues the SERP task when today's measurement failed", async () => {
    mocks.serpDepthOfProject.mockResolvedValue(20);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 101,
        status: "failed",
        depthRequested: 20,
        failedPages: [1, 2],
      },
    ]);

    await afterTrackedKeywordsAdded(2, {
      created: 1,
      skipped: 0,
      serpKeywordIds: [101],
    });

    expect(mocks.serpEnqueueAdd).toHaveBeenCalledTimes(1);
    expect(mocks.serpEnqueueAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^serp-first-\d+$/),
      {
        serpKeywordIds: [101],
        triggeredBy: "keyword-added",
        firstMeasurementForProjectId: 2,
      },
    );
    expect(mocks.enqueueOwnPositionFill).toHaveBeenCalledWith(2);
  });

  it("enqueues only the unmeasured units from a mixed batch", async () => {
    mocks.serpDepthOfProject.mockResolvedValue(20);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 101,
        status: "ok",
        depthRequested: 20,
        failedPages: [],
      },
      {
        serpKeywordId: 102,
        status: "partial",
        depthRequested: 30,
        failedPages: [],
      },
    ]);

    await afterTrackedKeywordsAdded(2, {
      created: 3,
      skipped: 0,
      serpKeywordIds: [101, 102, 103],
    });

    expect(mocks.serpEnqueueAdd).toHaveBeenCalledTimes(1);
    expect(mocks.serpEnqueueAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^serp-first-\d+$/),
      {
        serpKeywordIds: [103],
        triggeredBy: "keyword-added",
        firstMeasurementForProjectId: 2,
      },
    );
    expect(mocks.enqueueOwnPositionFill).toHaveBeenCalledWith(2);
  });
});
