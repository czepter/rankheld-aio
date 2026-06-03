import { describe, it, expect, vi } from "vitest";
import { processGscBackfill } from "../gsc-backfill";

describe("processGscBackfill", () => {
  it("rejects unsupported GSC levels before loading a property", async () => {
    const mockJob = {
      id: "test-job-1",
      data: {
        projectGscPropertyId: 1,
        level: "unsupported",
        projectId: 1,
      },
      progress: vi.fn(),
    } as never;

    await expect(processGscBackfill(mockJob)).rejects.toThrow(
      "Unsupported GSC level",
    );
  });
});
