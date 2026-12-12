import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  enqueueAllProjectSearchOpportunities,
  enqueueProjectSearchOpportunities,
} from "../search-opportunities-enqueue";

const mocks = vi.hoisted(() => ({
  add: vi.fn(),
  listSyncedConnectedProjects: vi.fn(),
  listProjectIdsWithRows: vi.fn(),
}));

vi.mock("#server/workers/queues", () => ({
  queues: { searchOpportunities: { add: mocks.add } },
}));
vi.mock("#server/repositories/analytics-source.repo", () => ({
  listSyncedConnectedProjects: mocks.listSyncedConnectedProjects,
}));
vi.mock("#server/repositories/search-opportunity.repo", () => ({
  listProjectIdsWithRows: mocks.listProjectIdsWithRows,
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }),
}));

describe("enqueueProjectSearchOpportunities", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.add.mockResolvedValue(undefined);
  });

  it("deduplicates on the project", async () => {
    await enqueueProjectSearchOpportunities(7, "daily-cron");

    expect(mocks.add).toHaveBeenCalledWith(
      "search-opportunities-project",
      { projectId: 7, triggeredBy: "daily-cron" },
      { deduplication: { id: "search-opportunities-project-7" } },
    );
  });

  it("never throws: a broken queue must not fail the fan-out", async () => {
    mocks.add.mockRejectedValue(new Error("redis down"));
    await expect(
      enqueueProjectSearchOpportunities(7, "daily-cron"),
    ).resolves.toBeUndefined();
  });
});

describe("enqueueAllProjectSearchOpportunities", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.add.mockResolvedValue(undefined);
  });

  it("queues each project once: those with synced analytics and those that still hold rows", async () => {
    mocks.listSyncedConnectedProjects.mockResolvedValue([
      { projectId: 1, analyticsSourceId: 10 },
      { projectId: 2, analyticsSourceId: 20 },
    ]);
    mocks.listProjectIdsWithRows.mockResolvedValue([2, 3]);

    const summary = await enqueueAllProjectSearchOpportunities("daily-cron");

    expect(summary).toEqual({ projects: 3 });
    expect(
      mocks.add.mock.calls.map(
        (call) => (call[1] as { projectId: number }).projectId,
      ),
    ).toEqual([1, 2, 3]);
  });

  it("queues nothing for an instance without analytics", async () => {
    mocks.listSyncedConnectedProjects.mockResolvedValue([]);
    mocks.listProjectIdsWithRows.mockResolvedValue([]);
    expect(await enqueueAllProjectSearchOpportunities("daily-cron")).toEqual({
      projects: 0,
    });
    expect(mocks.add).not.toHaveBeenCalled();
  });
});
