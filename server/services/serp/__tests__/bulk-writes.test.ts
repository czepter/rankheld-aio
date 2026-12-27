/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withOwnerLock: vi.fn(async (_projectId: number, fn: () => Promise<unknown>) =>
    fn(),
  ),
  assertMeasurementQuota: vi.fn(async () => {}),
  findTargetPageByProjectAndCuid: vi.fn(),
  findGroupByProjectAndCuid: vi.fn(),
  countByProjectAndCuids: vi.fn(),
  bulkUpdateByProjectAndCuids: vi.fn(),
  updateFetchFrequencyByProjectAndCuids: vi.fn(),
  listActiveFetchFrequenciesBySerpKeywordIds: vi.fn(),
  updateFetchFrequencies: vi.fn(async () => {}),
  updateFetchFrequency: vi.fn(async () => {}),
  listActiveFetchFrequenciesBySerpKeywordId: vi.fn(async () => []),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("../budget", () => ({
  withOwnerLock: mocks.withOwnerLock,
}));
vi.mock("../measurement-quota", () => ({
  assertMeasurementQuota: mocks.assertMeasurementQuota,
}));
vi.mock("#server/repositories/keyword-target-page.repo", () => ({
  findTargetPageByProjectAndCuid: mocks.findTargetPageByProjectAndCuid,
}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  findByProjectAndCuid: mocks.findGroupByProjectAndCuid,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  countByProjectAndCuids: mocks.countByProjectAndCuids,
  bulkUpdateByProjectAndCuids: mocks.bulkUpdateByProjectAndCuids,
  updateFetchFrequencyByProjectAndCuids:
    mocks.updateFetchFrequencyByProjectAndCuids,
  listActiveFetchFrequenciesBySerpKeywordIds:
    mocks.listActiveFetchFrequenciesBySerpKeywordIds,
  listActiveFetchFrequenciesBySerpKeywordId:
    mocks.listActiveFetchFrequenciesBySerpKeywordId,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  updateFetchFrequencies: mocks.updateFetchFrequencies,
  updateFetchFrequency: mocks.updateFetchFrequency,
}));

import { recomputeSerpKeywordFrequencies } from "../keyword-units";
import {
  bulkUpdateTrackedKeywordFetchFrequency,
  bulkUpdateTrackedKeywords,
} from "../writes";

describe("recomputeSerpKeywordFrequencies", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("short-circuits empty input with 0 DB queries", async () => {
    await recomputeSerpKeywordFrequencies([]);
    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordIds,
    ).not.toHaveBeenCalled();
    expect(mocks.updateFetchFrequencies).not.toHaveBeenCalled();
  });

  it("computes max frequency per active unit in 1 query and skips paused units (0 active rows)", async () => {
    mocks.listActiveFetchFrequenciesBySerpKeywordIds.mockResolvedValue([
      { serpKeywordId: 10, fetchFrequency: "low" },
      { serpKeywordId: 10, fetchFrequency: "high" },
      { serpKeywordId: 20, fetchFrequency: "low" },
      { serpKeywordId: 20, fetchFrequency: "medium" },
      // Unit 30 has 0 active rows (paused) -> must be omitted from updateFetchFrequencies!
    ]);

    await recomputeSerpKeywordFrequencies([10, 20, 30, 10]);

    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordIds,
    ).toHaveBeenCalledTimes(1);
    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordIds,
    ).toHaveBeenCalledWith([10, 20, 30]);

    expect(mocks.updateFetchFrequencies).toHaveBeenCalledTimes(1);
    const desired = mocks.updateFetchFrequencies.mock.calls[0]![0] as Map<
      number,
      string
    >;
    expect(desired).toEqual(
      new Map([
        [10, "high"],
        [20, "medium"],
      ]),
    );
    expect(desired.has(30)).toBe(false);
  });

  it("does not call updateFetchFrequencies when all affected units are paused", async () => {
    mocks.listActiveFetchFrequenciesBySerpKeywordIds.mockResolvedValue([]);

    await recomputeSerpKeywordFrequencies([10, 20]);

    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordIds,
    ).toHaveBeenCalledTimes(1);
    expect(mocks.updateFetchFrequencies).not.toHaveBeenCalled();
  });
});

describe("bulkUpdateTrackedKeywords", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("short-circuits empty cuids with 0 DB queries", async () => {
    const result = await bulkUpdateTrackedKeywords(42, [], { active: true });

    expect(result).toEqual({ updated: 0 });
    expect(mocks.withOwnerLock).not.toHaveBeenCalled();
    expect(mocks.assertMeasurementQuota).not.toHaveBeenCalled();
    expect(mocks.bulkUpdateByProjectAndCuids).not.toHaveBeenCalled();
    expect(mocks.countByProjectAndCuids).not.toHaveBeenCalled();
  });

  it("resolves targetPageId once across 200 cuids and updates in 1 query without recomputing frequencies", async () => {
    const cuids = Array.from({ length: 200 }, (_, i) => `kw-${i}`);
    mocks.findTargetPageByProjectAndCuid.mockResolvedValue({
      id: 99,
      url: "https://example.com/landing",
    });
    mocks.bulkUpdateByProjectAndCuids.mockResolvedValue(
      cuids.map((_, i) => ({ id: i + 1, serpKeywordId: i + 1000 })),
    );

    const result = await bulkUpdateTrackedKeywords(42, cuids, {
      targetPageId: "page-cuid-1",
    });

    expect(result).toEqual({ updated: 200 });
    expect(mocks.findTargetPageByProjectAndCuid).toHaveBeenCalledTimes(1);
    expect(mocks.findTargetPageByProjectAndCuid).toHaveBeenCalledWith(
      42,
      "page-cuid-1",
    );
    expect(mocks.bulkUpdateByProjectAndCuids).toHaveBeenCalledTimes(1);
    expect(mocks.bulkUpdateByProjectAndCuids).toHaveBeenCalledWith(42, cuids, {
      targetPageId: 99,
      targetPageUrl: "https://example.com/landing",
    });
    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordIds,
    ).not.toHaveBeenCalled();
    expect(mocks.updateFetchFrequencies).not.toHaveBeenCalled();
  });

  it("resolves groupId once across 200 cuids and returns { updated: 0 } when group is not owned by project", async () => {
    const cuids = Array.from({ length: 200 }, (_, i) => `kw-${i}`);
    mocks.findGroupByProjectAndCuid.mockResolvedValue(undefined);

    const result = await bulkUpdateTrackedKeywords(42, cuids, {
      groupId: "foreign-group",
    });

    expect(result).toEqual({ updated: 0 });
    expect(mocks.findGroupByProjectAndCuid).toHaveBeenCalledTimes(1);
    expect(mocks.bulkUpdateByProjectAndCuids).not.toHaveBeenCalled();
  });

  it("counts owned cuids without issuing an UPDATE when patch resolves to {}", async () => {
    mocks.countByProjectAndCuids.mockResolvedValue(2);

    const result = await bulkUpdateTrackedKeywords(
      42,
      ["kw-1", "kw-2", "kw-1"],
      {},
    );

    expect(result).toEqual({ updated: 2 });
    expect(mocks.countByProjectAndCuids).toHaveBeenCalledTimes(1);
    expect(mocks.countByProjectAndCuids).toHaveBeenCalledWith(42, [
      "kw-1",
      "kw-2",
    ]);
    expect(mocks.bulkUpdateByProjectAndCuids).not.toHaveBeenCalled();
    expect(mocks.updateFetchFrequencies).not.toHaveBeenCalled();
  });

  it("runs 1 bulk update + 1 batched frequency recompute when toggling active", async () => {
    mocks.bulkUpdateByProjectAndCuids.mockResolvedValue([
      { id: 1, serpKeywordId: 10 },
      { id: 2, serpKeywordId: 20 },
      { id: 3, serpKeywordId: 10 },
    ]);
    mocks.listActiveFetchFrequenciesBySerpKeywordIds.mockResolvedValue([
      { serpKeywordId: 10, fetchFrequency: "high" },
      { serpKeywordId: 20, fetchFrequency: "medium" },
    ]);

    const result = await bulkUpdateTrackedKeywords(
      42,
      ["kw-1", "kw-2", "kw-3"],
      { active: true },
    );

    expect(result).toEqual({ updated: 3 });
    expect(mocks.assertMeasurementQuota).toHaveBeenCalledTimes(1);
    expect(mocks.bulkUpdateByProjectAndCuids).toHaveBeenCalledTimes(1);
    expect(mocks.bulkUpdateByProjectAndCuids).toHaveBeenCalledWith(
      42,
      ["kw-1", "kw-2", "kw-3"],
      { active: true },
    );
    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordIds,
    ).toHaveBeenCalledTimes(1);
    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordIds,
    ).toHaveBeenCalledWith([10, 20]);
    expect(mocks.updateFetchFrequencies).toHaveBeenCalledTimes(1);
    expect(mocks.updateFetchFrequency).not.toHaveBeenCalled();
  });
});

describe("bulkUpdateTrackedKeywordFetchFrequency", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("performs 1 batched frequency recompute instead of N sequential per-unit recomputes", async () => {
    const cuids = Array.from({ length: 100 }, (_, i) => `kw-${i}`);
    mocks.updateFetchFrequencyByProjectAndCuids.mockResolvedValue(
      cuids.map((_, i) => ({ serpKeywordId: (i % 60) + 1 })),
    );
    mocks.listActiveFetchFrequenciesBySerpKeywordIds.mockResolvedValue(
      Array.from({ length: 60 }, (_, i) => ({
        serpKeywordId: i + 1,
        fetchFrequency: "high",
      })),
    );

    const result = await bulkUpdateTrackedKeywordFetchFrequency(
      42,
      cuids,
      "high",
    );

    expect(result).toEqual({ updated: 100 });
    expect(mocks.updateFetchFrequencyByProjectAndCuids).toHaveBeenCalledTimes(
      1,
    );
    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordIds,
    ).toHaveBeenCalledTimes(1);
    expect(
      mocks.listActiveFetchFrequenciesBySerpKeywordId,
    ).not.toHaveBeenCalled();
    expect(mocks.updateFetchFrequencies).toHaveBeenCalledTimes(1);
    expect(mocks.updateFetchFrequency).not.toHaveBeenCalled();
  });
});
