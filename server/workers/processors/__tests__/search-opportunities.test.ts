import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";

import { processSearchOpportunities } from "../search-opportunities";

const mocks = vi.hoisted(() => ({
  compute: vi.fn(),
  fanOut: vi.fn(),
}));

vi.mock("#server/services/performance/search-opportunities", () => ({
  computeProjectSearchOpportunities: mocks.compute,
}));
vi.mock("#server/services/performance/search-opportunities-enqueue", () => ({
  enqueueAllProjectSearchOpportunities: mocks.fanOut,
}));
vi.mock("../../lib/job-logger", () => ({
  jobLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

describe("processSearchOpportunities", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fans out when the job names no project", async () => {
    mocks.fanOut.mockResolvedValue({ projects: 4 });
    expect(
      await processSearchOpportunities({ data: { triggeredBy: "daily-cron" } }),
    ).toEqual({ projects: 4 });
    expect(mocks.fanOut).toHaveBeenCalledWith("daily-cron");
    expect(mocks.compute).not.toHaveBeenCalled();
  });

  it("ranks the named project", async () => {
    mocks.compute.mockResolvedValue({ status: "ranked", pages: 3 });
    await processSearchOpportunities({ data: { projectId: 9 } });
    expect(mocks.compute).toHaveBeenCalledWith(9);
  });

  it("does not retry a project that no longer exists", async () => {
    mocks.compute.mockRejectedValue(new ServiceError(404, "Project not found"));
    await expect(
      processSearchOpportunities({ data: { projectId: 9 } }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("lets other errors through so the queue retries", async () => {
    mocks.compute.mockRejectedValue(new Error("db down"));
    await expect(
      processSearchOpportunities({ data: { projectId: 9 } }),
    ).rejects.toThrow("db down");
  });
});
