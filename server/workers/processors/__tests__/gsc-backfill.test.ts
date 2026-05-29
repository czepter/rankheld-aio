import { describe, it, expect, vi, beforeEach } from "vitest";
import { processGscBackfill } from "../gsc-backfill";

describe("processGscBackfill", () => {
  it("should process backfill job and return rowsWritten", async () => {
    const mockJob = {
      id: "test-job-1",
      data: {
        projectGscPropertyId: 1,
        level: "daily",
      },
      progress: vi.fn(),
    };

    const result = await processGscBackfill(mockJob);

    expect(result).toBeDefined();
    expect(result.level).toBe("daily");
    expect(result.rowsWritten).toBeDefined();
    expect(typeof result.rowsWritten).toBe("number");
  });
});
