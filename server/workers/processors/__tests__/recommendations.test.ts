import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";

import { processRecommendations } from "../recommendations";

const mocks = vi.hoisted(() => ({
  compute: vi.fn(),
  fanOut: vi.fn(),
}));

vi.mock("#server/services/recommendations/compute", () => ({
  computeProjectRecommendations: mocks.compute,
}));
vi.mock("#server/services/recommendations/enqueue", () => ({
  enqueueAllProjectRecommendations: mocks.fanOut,
}));
vi.mock("../../lib/job-logger", () => ({
  jobLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

describe("processRecommendations", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fans out when the job names no project", async () => {
    mocks.fanOut.mockResolvedValue({ projects: 4 });

    await expect(
      processRecommendations({ data: { triggeredBy: "daily" } }),
    ).resolves.toEqual({ projects: 4 });
    expect(mocks.fanOut).toHaveBeenCalledWith("daily");
    expect(mocks.compute).not.toHaveBeenCalled();
  });

  it("computes the named project", async () => {
    mocks.compute.mockResolvedValue({ projectId: 9 });

    await processRecommendations({ data: { projectId: 9 } });

    expect(mocks.compute).toHaveBeenCalledWith(9);
    expect(mocks.fanOut).not.toHaveBeenCalled();
  });

  it("does not retry a project that no longer exists", async () => {
    mocks.compute.mockRejectedValue(new ServiceError(404, "Project not found"));

    await expect(
      processRecommendations({ data: { projectId: 9 } }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("lets other failures retry", async () => {
    const failure = new Error("db down");
    mocks.compute.mockRejectedValue(failure);

    await expect(
      processRecommendations({ data: { projectId: 9 } }),
    ).rejects.toBe(failure);
  });
});
