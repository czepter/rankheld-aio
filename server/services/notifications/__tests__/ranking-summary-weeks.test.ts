import { describe, expect, it, vi } from "vitest";

import { loadKeywordWeeks } from "#server/services/notifications/ranking-summary";

// A measurement is the stored result of a unit for one day. loadKeywordWeeks
// must tell "no row in the week" (not measured) apart from "a row without our
// domain" (unranked); summarizeWeek relies on that.

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map(),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listActiveSerpKeywordIdsByProject: async () => [
    { serpKeywordId: 1 },
    { serpKeywordId: 2 },
    { serpKeywordId: 3 },
  ],
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: async (ids: number[]) =>
    ids.map((id) => ({
      id,
      keyword: `kw ${id}`,
      normalizedKeyword: `kw ${id}`,
      locationCode: 2276,
      languageCode: "de",
    })),
  findVolumesByNormalizedKeywords: async () => [],
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: async () => [],
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listRange: async (_ids: number[], domain: string) =>
    (await import("#server/test/own-position-rows")).withStoredOwn(
      storedDays,
      domain,
    ),
}));
const storedDays = [
  // unit 1: measured both weeks, ranked
  { serpKeywordId: 1, date: "2026-08-26", items: [own(8)] },
  { serpKeywordId: 1, date: "2026-09-02", items: [own(5)] },
  // unit 2: measured only the week before (weekly cadence)
  { serpKeywordId: 2, date: "2026-08-27", items: [own(4)] },
  // unit 3: measured this week, our domain not on the page
  { serpKeywordId: 3, date: "2026-08-25", items: [own(6)] },
  { serpKeywordId: 3, date: "2026-09-03", items: [] },
];
vi.mock("#server/emails/send", () => ({ sendEmail: vi.fn() }));
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));

function own(rank: number) {
  return {
    rank,
    url: "https://meinshop.de/p",
    domain: "meinshop.de",
    title: "own",
  };
}

describe("loadKeywordWeeks", () => {
  it("flags which week has a measurement, separately from the rank", async () => {
    const rows = await loadKeywordWeeks(
      1,
      "meinshop.de",
      { startDate: "2026-08-31", endDate: "2026-09-06" },
      { startDate: "2026-08-24", endDate: "2026-08-30" },
    );

    expect(
      rows.map((r) => ({
        keyword: r.keyword,
        position: r.position,
        previousPosition: r.previousPosition,
        measuredCurrent: r.measuredCurrent,
        measuredPrevious: r.measuredPrevious,
      })),
    ).toEqual([
      {
        keyword: "kw 1",
        position: 5,
        previousPosition: 8,
        measuredCurrent: true,
        measuredPrevious: true,
      },
      {
        keyword: "kw 2",
        position: null,
        previousPosition: 4,
        measuredCurrent: false,
        measuredPrevious: true,
      },
      {
        keyword: "kw 3",
        position: null,
        previousPosition: 6,
        measuredCurrent: true,
        measuredPrevious: true,
      },
    ]);
  });
});
