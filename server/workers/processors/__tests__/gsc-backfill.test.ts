import { describe, it, expect, vi } from "vitest";
import { chunkRowsForInsert, processGscBackfill } from "../gsc-backfill";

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

  it("chunks large GSC pages below the PostgreSQL parameter limit", () => {
    const rows = Array.from({ length: 25_000 }, (_, index) => ({
      keys: ["2026-06-03", `https://example.com/${index}`],
      clicks: index,
      impressions: index + 1,
      ctr: 0.5,
      position: 2.5,
    }));

    const chunks = chunkRowsForInsert(rows, 8);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.flat()).toHaveLength(rows.length);
    expect(Math.max(...chunks.map((chunk) => chunk.length * 8))).toBeLessThan(
      65_535,
    );
  });
});
