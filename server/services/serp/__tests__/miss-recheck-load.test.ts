import { beforeEach, describe, expect, it, vi } from "vitest";

import { shouldRecheckMiss } from "#server/services/serp/miss-recheck";

const mocks = vi.hoisted(() => ({
  listRecentBefore: vi.fn(),
  listByUnitsInRange: vi.fn(),
}));

vi.mock("#server/repositories/account-quota.repo", () => ({
  // The one tracking project measures at 50.
  findSerpDepthByProjectIds: async () => new Map([[7, 50]]),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listRecentBefore: mocks.listRecentBefore,
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: mocks.listByUnitsInRange,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listWithProjectBySerpKeywordId: async () => [
    { active: true, projectId: 7, projectName: "50mm-freunde.de" },
  ],
}));

/** A stored day: `count` organic results, ours at `own` when given. */
function day(date: string, count: number, own?: number) {
  return {
    serpKeywordId: 1,
    date,
    resultCount: count,
    items: Array.from({ length: count }, (_, i) => {
      const domain = i + 1 === own ? "50mm-freunde.de" : `other${i}.de`;
      return { rank: i + 1, url: `https://${domain}/`, domain, title: domain };
    }),
  };
}

// Stored as before RANKH-115 too: `ok` at 50 although the list ended at 30.
function measurement(date: string, status: string) {
  return {
    serpKeywordId: 1,
    date,
    status,
    depthRequested: 50,
    depthFetched: 50,
  };
}

const recheck = () =>
  shouldRecheckMiss(1, "2026-12-20", day("x", 50).items, 50);

describe("shouldRecheckMiss", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rechecks 11 -> short list without the page -> missing", async () => {
    mocks.listRecentBefore.mockResolvedValue([
      day("2026-12-19", 30),
      day("2026-12-18", 50, 11),
    ]);
    mocks.listByUnitsInRange.mockResolvedValue([
      measurement("2026-12-18", "ok"),
      measurement("2026-12-19", "ok"),
    ]);

    await expect(recheck()).resolves.toBe(true);
  });

  it("does not recheck after a short list with no earlier known position", async () => {
    mocks.listRecentBefore.mockResolvedValue([day("2026-12-19", 30)]);
    mocks.listByUnitsInRange.mockResolvedValue([
      measurement("2026-12-19", "partial"),
    ]);

    await expect(recheck()).resolves.toBe(false);
  });
});
