/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listAllOrderedByLastMeasured: vi.fn(),
  countBySerpKeywordId: vi.fn(),
  listSerpFetchSummariesSince: vi.fn(),
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  listAllOrderedByLastMeasured: mocks.listAllOrderedByLastMeasured,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  countBySerpKeywordId: mocks.countBySerpKeywordId,
}));
vi.mock("#server/repositories/worker-task-event.repo", () => ({
  listSerpFetchSummariesSince: mocks.listSerpFetchSummariesSince,
}));

import { listDataForSeoKeywords } from "#server/services/admin/dataforseo";

const unit = (id: number, active = true) => ({
  id,
  keyword: `kw ${id}`,
  locationCode: 2276,
  languageCode: "de",
  device: "desktop",
  fetchFrequency: "medium",
  active,
  lastMeasuredAt: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listSerpFetchSummariesSince.mockResolvedValue([]);
});

describe("listDataForSeoKeywords — idle units", () => {
  it("passes the number of active trackings through next to the number of all trackings", async () => {
    mocks.listAllOrderedByLastMeasured.mockResolvedValue([
      unit(1),
      unit(2),
      unit(3),
    ]);
    mocks.countBySerpKeywordId.mockResolvedValue([
      { serpKeywordId: 1, trackedByCount: 2, activeTrackedByCount: 1 },
      { serpKeywordId: 2, trackedByCount: 1, activeTrackedByCount: 0 },
    ]);

    const rows = await listDataForSeoKeywords();

    expect(
      rows.map((row) => [row.id, row.trackedByCount, row.activeTrackedByCount]),
    ).toEqual([
      [1, 2, 1],
      [2, 1, 0], // only paused trackings: idle
      [3, 0, 0], // nobody tracks it: idle as well
    ]);
  });
});

describe("listDataForSeoKeywords — refresh cycle", () => {
  it("returns each unit's cadence and reads an unknown value as weekly", async () => {
    mocks.listAllOrderedByLastMeasured.mockResolvedValue(
      ["high", "low", "bogus"].map((fetchFrequency, index) => ({
        ...unit(index + 1),
        fetchFrequency,
      })),
    );
    mocks.countBySerpKeywordId.mockResolvedValue([]);

    const rows = await listDataForSeoKeywords();

    expect(rows.map((row) => row.fetchFrequency)).toEqual([
      "high",
      "low",
      "medium",
    ]);
  });
});
