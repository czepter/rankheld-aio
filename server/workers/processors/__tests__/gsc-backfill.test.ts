import { describe, it, expect, vi } from "vitest";
import {
  chunkRowsForInsert,
  processGscBackfill,
  shouldQueueUnassignedKeywordDeriveForBackfill,
  updateJobProgress,
} from "../gsc-backfill";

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

  it("updates BullMQ job progress through updateProgress", async () => {
    const job = {
      updateProgress: vi.fn(async () => undefined),
    };

    await updateJobProgress(job, 0.42);

    expect(job.updateProgress).toHaveBeenCalledWith(0.42);
  });

  it("queues unassigned keyword derivation only after all required backfill level pairs are complete", () => {
    expect(
      shouldQueueUnassignedKeywordDeriveForBackfill({
        completedLevel: "daily_query",
        completedLevels: ["daily"],
      }),
    ).toBe(false);

    expect(
      shouldQueueUnassignedKeywordDeriveForBackfill({
        completedLevel: "daily_query_page",
        completedLevels: [
          "daily",
          "daily_query",
          "daily_country",
          "daily_query_country",
          "daily_page",
        ],
      }),
    ).toBe(true);

    expect(
      shouldQueueUnassignedKeywordDeriveForBackfill({
        completedLevel: "daily_page_country",
        completedLevels: [
          "daily",
          "daily_query",
          "daily_country",
          "daily_query_country",
          "daily_page",
          "daily_query_page",
        ],
      }),
    ).toBe(false);
  });
});
