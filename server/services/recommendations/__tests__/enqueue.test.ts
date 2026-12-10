import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  enqueueAllProjectRecommendations,
  enqueueProjectRecommendations,
} from "../enqueue";

const mocks = vi.hoisted(() => ({
  add: vi.fn(),
  listAllProjects: vi.fn(),
}));

vi.mock("#server/workers/queues", () => ({
  queues: { recommendations: { add: mocks.add } },
}));
vi.mock("#server/services/scheduling/fanout", () => ({
  listAllProjects: mocks.listAllProjects,
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }),
}));

describe("enqueueProjectRecommendations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.add.mockResolvedValue(undefined);
  });

  it("deduplicates on the project, so a burst of triggers is one job", async () => {
    await enqueueProjectRecommendations(7, "audit-completed");
    await enqueueProjectRecommendations(7, "cwv-scheduled");

    expect(mocks.add).toHaveBeenCalledTimes(2);
    for (const call of mocks.add.mock.calls) {
      expect(call[2]).toEqual({
        deduplication: {
          id: "recommendations-project-7",
          keepLastIfActive: true,
        },
      });
    }
    expect(mocks.add.mock.calls[0]?.[1]).toEqual({
      projectId: 7,
      triggeredBy: "audit-completed",
    });
  });

  it("never throws: a broken queue must not fail the caller", async () => {
    mocks.add.mockRejectedValue(new Error("redis down"));
    await expect(
      enqueueProjectRecommendations(1, "x"),
    ).resolves.toBeUndefined();
  });

  it("fans out one job per project", async () => {
    mocks.listAllProjects.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);

    await expect(enqueueAllProjectRecommendations("daily")).resolves.toEqual({
      projects: 3,
    });
    expect(
      mocks.add.mock.calls.map((call) => call[2].deduplication.id),
    ).toEqual([
      "recommendations-project-1",
      "recommendations-project-2",
      "recommendations-project-3",
    ]);
  });
});
